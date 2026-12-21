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

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = { pdf: "pdf", html: "html", htm: "html", md: "markdown", markdown: "markdown", txt: "text" };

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

  router.post("/documents", admin, bigJson, async (req: Request, res: Response) => {
    const { filename, content_base64, strategy = "heading" } = (req.body ?? {}) as Record<string, string>;
    const type = typeof filename === "string" ? sourceType(filename) : null;
    if (!type) {
      res.status(415).json({ detail: "Upload a .pdf, .html, .md or .txt file" });
      return;
    }
    if (!["fixed", "recursive", "heading"].includes(strategy)) {
      res.status(422).json({ detail: "strategy must be fixed, recursive or heading" });
      return;
    }
    const bytes = Buffer.from(String(content_base64 ?? ""), "base64");
    if (bytes.length === 0 || bytes.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({ detail: "The file must be between 1 byte and 10 MB" });
      return;
    }
    const hash = createHash("sha256").update(bytes).digest("hex");
    const dir = config.uploadDir ?? "uploads";
    const path = join(dir, `${hash}.${filename.split(".").pop()!.toLowerCase()}`);
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(path, bytes);
      const doc = await createDocument(db, { filename, sourceType: type, storagePath: path, contentHash: hash, strategy });
      if (doc.created) await queueOf(deps).enqueue("ingest_document", { documentId: doc.id }, { dedupeKey: doc.id });
      res.status(doc.created ? 202 : 200).json({ id: doc.id, status: doc.created ? "pending" : "exists" });
    } catch (err) {
      console.error("Saving an upload failed:", err);
      res.status(503).json({ detail: "Could not save the document" });
    }
  });

  router.get("/documents", admin, async (_req: Request, res: Response) => {
    res.json({ documents: await listDocuments(db) });
  });

  router.delete("/documents/:id", admin, async (req: Request, res: Response) => {
    const r = await db.query("delete from documents where id::text = $1", [String(req.params.id)]);
    res.status(r.rowCount ? 204 : 404).end();
  });

  // Try a search by hand (internal).
  router.post("/search", admin, async (req: Request, res: Response) => {
    const query = String(req.body?.query ?? "").trim();
    if (!query) {
      res.status(422).json({ detail: "query is required" });
      return;
    }
    res.json(await hybridSearch(deps, query, Math.min(Number(req.body?.k) || 5, 20)));
  });

  // services/ai's search tool (5.11). `scope` becomes the tenant filter in Phase 7.
  router.post("/internal/search", internalOnly(config.internalToken), async (req: Request, res: Response) => {
    const query = String(req.body?.query ?? "").trim().slice(0, 500);
    if (!query) {
      res.json({ chunks: [] });
      return;
    }
    try {
      const { chunks } = await hybridSearch(deps, query, Math.min(Number(req.body?.k) || 5, 10));
      res.json({ chunks: chunks.map((c) => ({ id: c.id, title: c.title, heading: c.heading, content: c.content })) });
    } catch (err) {
      console.error("Internal search failed:", err);
      res.status(503).json({ detail: "Search unavailable" });
    }
  });

  return router;
}
