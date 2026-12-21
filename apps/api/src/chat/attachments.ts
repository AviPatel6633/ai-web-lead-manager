// Visitor attachments (6.11): an image or PDF of what they need. The file is
// saved, the AI service reads it, and the text becomes a visitor message so the
// lead extraction (Phase 4) sees it like anything typed. Works on the internal
// chat page and, scoped to the website, on the widget's public API.
import { traceHeaders, tracedRoute } from "../telemetry/tracing.js";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import express, { type Request, type Response } from "express";
import { withTransaction } from "../db/transaction.js";
import type { Website } from "../websites/repository.js";
import { estimateTokens } from "./history.js";
import { conversationExists, createConversation, insertCalls, type CallUsage } from "./repository.js";
import type { ChatDeps } from "./routes.js";
import { safetyFlags } from "./safety.js";
import { DEFAULT_ORG_ID } from "../orgs/constants.js";
import { featureOn } from "../orgs/features.js";
import { getOrg, limitReached } from "../orgs/repository.js";

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const ATTACHMENT_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A file's first bytes, so a renamed .exe can't pass as a picture.
function looksLike(mediaType: string, bytes: Buffer): boolean {
  const hex = bytes.subarray(0, 12).toString("hex");
  switch (mediaType) {
    case "image/png":
      return hex.startsWith("89504e470d0a1a0a");
    case "image/jpeg":
      return hex.startsWith("ffd8ff");
    case "image/gif":
      return bytes.subarray(0, 4).toString("latin1") === "GIF8";
    case "image/webp":
      return bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
    case "application/pdf":
      return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    default:
      return false;
  }
}

// The message saved for the visitor: the file's name, then what it says.
export function attachmentMessage(filename: string, text: string): string {
  return `[Attached file: ${filename}]\n${text}`.slice(0, 4000);
}

export function attachmentHandler({ config, db, fetch: fetchFn }: ChatDeps) {
  return [
    tracedRoute("visitor attachment"),
    express.json({ limit: "8mb" }),
    async (req: Request, res: Response) => {
      const website = (res.locals.website as Website | undefined) ?? null;
      const b = (req.body ?? {}) as Record<string, unknown>;
      const filename = typeof b.filename === "string" ? b.filename.replace(/[^\w .()-]/g, "_").slice(0, 120) : "";
      const mediaType = String(b.media_type ?? "");
      const id0 = b.conversationId ?? null;
      if (id0 !== null && (typeof id0 !== "string" || !UUID.test(id0))) {
        res.status(422).json({ detail: "conversationId must be the id of an existing conversation" });
        return;
      }
      if (!filename || !(mediaType in ATTACHMENT_TYPES)) {
        res.status(415).json({ detail: "Attach a PNG, JPEG, WebP or GIF picture, or a PDF" });
        return;
      }
      const bytes = Buffer.from(String(b.content_base64 ?? ""), "base64");
      if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
        res.status(413).json({ detail: "The file must be smaller than 5 MB" });
        return;
      }
      if (!looksLike(mediaType, bytes)) {
        res.status(415).json({ detail: "The file's content doesn't match its type" });
        return;
      }

      let conversationId = id0 as string | null;
      const websiteId = website?.id ?? null;
      let path: string;
      try {
        // 7.6, 7.7: the organization must allow attachments and have budget left.
        const org = await getOrg(db, website?.org_id ?? DEFAULT_ORG_ID);
        if (!org || !featureOn(org.features, "attachments")) {
          res.status(403).json({ detail: "Attachments are switched off for this chat", code: "feature_off" });
          return;
        }
        const limit = await limitReached(db, org, conversationId === null);
        if (limit) {
          res.status(403).json({ ...limit, fallbackContact: website?.settings.fallbackContact || org.settings?.fallbackContact || "" });
          return;
        }
        if (conversationId === null) conversationId = await createConversation(db, websiteId);
        else if (!(await conversationExists(db, conversationId, websiteId))) {
          res.status(404).json({ detail: "Conversation not found" });
          return;
        }
        const dir = join(config.uploadDir ?? "uploads", "attachments");
        path = join(dir, `${randomUUID()}.${ATTACHMENT_TYPES[mediaType]}`);
        await mkdir(dir, { recursive: true });
        await writeFile(path, bytes);
      } catch (err) {
        console.error("Saving an attachment failed:", err);
        res.status(503).json({ detail: "Could not save the file" });
        return;
      }

      let read: { text: string; usage: CallUsage[]; safety?: unknown };
      try {
        const upstream = await fetchFn(`${config.aiServiceUrl}/attachments/read`, {
          method: "POST",
          headers: { "content-type": "application/json", ...traceHeaders() },
          body: JSON.stringify({ filename, media_type: mediaType, data: bytes.toString("base64") }),
          signal: AbortSignal.timeout(config.aiServiceTimeoutMs),
        });
        const body = (await upstream.json()) as Record<string, unknown>;
        if (!upstream.ok || typeof body.text !== "string" || !Array.isArray(body.usage)) {
          console.error(`AI service could not read an attachment (status ${upstream.status})`);
          res.status(upstream.status === 422 ? 422 : 502).json({ detail: "The file could not be read", conversationId });
          return;
        }
        read = body as unknown as typeof read;
      } catch (err) {
        console.error("AI service unreachable for an attachment:", err);
        res.status(502).json({ detail: "AI service unavailable", conversationId });
        return;
      }

      const content = attachmentMessage(filename, read.text);
      try {
        const attachmentId = await withTransaction(db, async (client) => {
          await client.query(
            "insert into messages (conversation_id, role, content, tokens) values ($1, 'user', $2, $3)",
            [conversationId, content, estimateTokens(content)],
          );
          await client.query(
            "update conversations set updated_at = now(), status = 'open', ended_at = null where id = $1",
            [conversationId],
          );
          const row = await client.query<{ id: string }>(
            `insert into attachments (conversation_id, filename, media_type, storage_path, extracted_text)
             values ($1, $2, $3, $4, $5) returning id`,
            [conversationId, filename, mediaType, path, read.text],
          );
          await insertCalls(client, conversationId, null, read.usage);
          for (const flag of safetyFlags(read.safety)) {
            await client.query(
              "insert into safety_events (conversation_id, website_id, kind, detail) values ($1, $2, $3, $4)",
              [conversationId, websiteId, flag.kind, JSON.stringify(flag.detail ?? {})],
            );
          }
          return row.rows[0].id;
        });
        res.status(201).json({ conversationId, attachmentId, filename, text: read.text });
      } catch (err) {
        console.error("Database error saving an attachment:", err);
        res.status(503).json({ detail: "Database unavailable", conversationId });
      }
    },
  ];
}
