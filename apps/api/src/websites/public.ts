// The widget's public API (6.1-6.5): everything under /api/public/:siteKey.
// Order per request: find the website by its site key -> CORS check for that
// website's origins (6.4) -> rate limits (6.5) -> the same chat routes as the
// internal page, scoped to this website.
import { Router, type NextFunction, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { chatRouter } from "../chat/routes.js";
import { queueOf, type JobQueue } from "../jobs/jobQueue.js";
import type { Limiter } from "../security/rateLimit.js";
import { websiteByKey, type Website } from "./repository.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
  queue?: JobQueue;
  limiter: Limiter;
}

// 6.4: a website lists the origins allowed to embed it; an empty list allows any.
export function originAllowed(website: Website, origin: string | undefined): boolean {
  if (!origin) return true; // not a browser cross-site call (curl, same-origin)
  if (website.allowed_origins.length === 0) return true;
  return website.allowed_origins.includes(origin);
}

export function publicRouter(deps: PublicDeps): Router {
  const { db, config, limiter } = deps;
  const router = Router({ mergeParams: true });

  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const siteKey = String(req.params.siteKey ?? "");
    let website: Website | null = null;
    try {
      website = /^[a-z0-9][a-z0-9_-]{7,63}$/.test(siteKey) ? await websiteByKey(db, siteKey) : null;
    } catch (err) {
      console.error("Database error loading a website:", err);
      res.status(503).json({ detail: "Database unavailable" });
      return;
    }
    if (!website) {
      res.status(404).json({ detail: "Unknown site key" });
      return;
    }
    const origin = req.headers.origin;
    if (!originAllowed(website, origin)) {
      res.status(403).json({ detail: "This website may not embed the chat" });
      return;
    }
    if (origin) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      res.setHeader("access-control-max-age", "600");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    res.locals.website = website;
    next();
  });

  // Only chat messages cost money, so only they are limited.
  const limited = async (req: Request, res: Response, next: NextFunction) => {
    const website = res.locals.website as Website;
    if (!website.active) {
      res.status(403).json({ detail: "Chat is offline", code: "offline", fallbackContact: website.settings.fallbackContact ?? "" });
      return;
    }
    const ip = req.ip ?? "unknown";
    const perIp = await limiter.hit(`ip:${website.id}:${ip}`, config.rateLimitPerIp ?? 20, 60);
    const perSite = await limiter.hit(`site:${website.id}`, config.rateLimitPerSite ?? 300, 60);
    if (!perIp.allowed || !perSite.allowed) {
      res.setHeader("retry-after", String(Math.max(perIp.retryAfter, perSite.retryAfter)));
      res.status(429).json({ detail: "Too many messages, please wait a moment", code: "rate_limited" });
      db.query(
        "insert into safety_events (website_id, kind, detail) values ($1, 'rate_limited', $2)",
        [website.id, JSON.stringify({ scope: perIp.allowed ? "site" : "ip" })],
      ).catch(() => {});
      return;
    }
    next();
  };
  router.post(["/chat", "/chat/stream", "/attachments"], limited);

  router.get("/config", (_req: Request, res: Response) => {
    const w = res.locals.website as Website;
    const s = w.settings;
    res.setHeader("cache-control", "public, max-age=60");
    res.json({
      name: w.name,
      active: w.active,
      isDemo: w.is_demo,
      assistantName: s.assistantName ?? "Assistant",
      greeting: s.greeting ?? `Hi! I'm here to help with ${w.name}. What can I do for you?`,
      quickReplies: s.quickReplies ?? [],
      primaryColor: s.primaryColor ?? "#0f766e",
      launcherText: s.launcherText ?? "Chat with us",
      privacyNote: s.privacyNote ?? "This chat is answered by an AI assistant. Messages are saved so the team can follow up.",
      privacyUrl: s.privacyUrl ?? "",
    });
  });

  router.post("/conversations/:id/end", async (req: Request, res: Response) => {
    const w = res.locals.website as Website;
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    const ended = await db.query(
      "update conversations set status = 'ended', ended_at = now() where id = $1 and website_id = $2 returning id",
      [id, w.id],
    );
    if (!ended.rowCount) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    await queueOf(deps).enqueue("extract_lead", { conversationId: id }, { dedupeKey: id });
    res.status(202).json({ conversationId: id, status: "ended" });
  });

  // /chat, /chat/stream and /conversations/:id/messages, scoped to this website.
  router.use(chatRouter({ config, db, fetch: deps.fetch }));
  return router;
}
