// Knowledge base endpoints (Phase 5). Uploads and the document list are internal
// (ADMIN_TOKEN until sign-in); /internal/search is for services/ai's search tool.
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import express, { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { requireAdmin } from "../http/adminAuth.js";
import { queueOf, type JobQueue } from "../jobs/jobQueue.js";
import { createDocument, listDocuments } from "./repository.js";
import { hybridSearch } from "./search.js";
import { DEFAULT_ORG_ID } from "../orgs/constants.js";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = { pdf: "pdf", html: "html", htm: "html", md: "markdown", markdown: "markdown", txt: "text" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One uploaded knowledge file for one organization (5.2, 7.4): checked, saved
// under UPLOAD_DIR and queued for ingestion. Used by ADMIN_TOKEN scripts and
// the dashboard.
export async function saveDocumentUpload(
  deps: { config: Config; db: Pool; queue?: JobQueue },
  orgId: string,
  body: unknown,
): Promise<{ status: number; body: object }> {
  const { filename, content_base64, strategy = "heading" } = (body ?? {}) as Record<string, string>;
  const type = typeof filename === "string" ? sourceType(filename) : null;
  if (!type) return { status: 415, body: { detail: "Upload a .pdf, .html, .md or .txt file" } };
  if (!["fixed", "recursive", "heading"].includes(strategy)) {
    return { status: 422, body: { detail: "strategy must be fixed, recursive or heading" } };
  }
  const bytes = Buffer.from(String(content_base64 ?? ""), "base64");
  if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) {
    return { status: 413, body: { detail: "The file must be between 1 byte and 10 MB" } };
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  const dir = join(deps.config.uploadDir ?? "uploads", orgId);
  const path = join(dir, `${hash}.${filename.split(".").pop()!.toLowerCase()}`);
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path, bytes);
    const doc = await createDocument(deps.db, { orgId, filename, sourceType: type, storagePath: path, contentHash: hash, strategy });
    if (doc.created) await queueOf(deps).enqueue("ingest_document", { documentId: doc.id }, { dedupeKey: doc.id });
    return { status: doc.created ? 202 : 200, body: { id: doc.id, status: doc.created ? "pending" : "exists" } };
  } catch (err) {
    console.error("Saving an upload failed:", err);
    return { status: 503, body: { detail: "Could not save the document" } };
  }
}

export function sourceType(filename: string): string | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  return TYPES[ext] ?? null;
}

function internalOnly(token: string | undefined) {
  return (req: Request, res: Response, next: () => void) => {
    const given = Buffer.from(String(req.headers["x-internal-token"] ?? ""));
    const want = Buffer.from(token ?? "");
    if (!token || given.length !== want.length || !timingSafeEqual(given, want)) {
      res.status(401).json({ detail: "Unauthorized" });
      return;
    }
    next();
  };
}

export function knowledgeRouter(deps: { config: Config; db: Pool; fetch: typeof fetch; queue?: JobQueue }): Router {
  const { config, db } = deps;
  const router = Router();
  const admin = requireAdmin(config.adminToken);
  // Uploads arrive as base64 JSON: 10 MB of file is ~13.4 MB of text.
  const bigJson = express.json({ limit: "15mb" });

  // ADMIN_TOKEN scripts may name an organization; otherwise the Default one.
  const orgOf = (req: Request) => {
    const given = String(req.body?.orgId ?? req.query.orgId ?? "");
    return UUID.test(given) ? given : DEFAULT_ORG_ID;
  };

  router.post("/documents", admin, bigJson, async (req: Request, res: Response) => {
    const r = await saveDocumentUpload(deps, orgOf(req), req.body);
    res.status(r.status).json(r.body);
  });

  router.get("/documents", admin, async (req: Request, res: Response) => {
    res.json({ documents: await listDocuments(db, orgOf(req)) });
  });

  router.delete("/documents/:id", admin, async (req: Request, res: Response) => {
    const r = await db.query("delete from documents where id::text = $1 and org_id = $2", [String(req.params.id), orgOf(req)]);
    res.status(r.rowCount ? 204 : 404).end();
  });

  // Try a search by hand (internal).
  router.post("/search", admin, async (req: Request, res: Response) => {
    const query = String(req.body?.query ?? "").trim();
    if (!query) {
      res.status(422).json({ detail: "query is required" });
      return;
    }
    res.json(await hybridSearch(deps, orgOf(req), query, Math.min(Number(req.body?.k) || 5, 20)));
  });

  // services/ai's search tool (5.11). `scope` is the organization the chat
  // belongs to (7.4), set by the API when it started the turn.
  router.post("/internal/search", internalOnly(config.internalToken), async (req: Request, res: Response) => {
    const query = String(req.body?.query ?? "").trim().slice(0, 500);
    const scope = String(req.body?.scope ?? "");
    if (!UUID.test(scope)) {
      res.status(422).json({ detail: "scope must be an organization id" });
      return;
    }
    if (!query) {
      res.json({ chunks: [] });
      return;
    }
    try {
      const { chunks } = await hybridSearch(deps, scope, query, Math.min(Number(req.body?.k) || 5, 10));
      res.json({ chunks: chunks.map((c) => ({ id: c.id, title: c.title, heading: c.heading, content: c.content })) });
    } catch (err) {
      console.error("Internal search failed:", err);
      res.status(503).json({ detail: "Search unavailable" });
    }
  });

  return router;
}
