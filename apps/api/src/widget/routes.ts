// The public widget API: what the script tag on a client's website talks to.
//   GET  /api/widget/:siteKey/config                       look and greeting
//   POST /api/widget/:siteKey/chat                         one chat turn
//   GET  /api/widget/:siteKey/conversations/:id/messages   reopen this visitor's chat
// CORS: only the client's allowed websites may call it (any, if the list is empty).
import { Router, type NextFunction, type Request, type Response } from "express";
import { parseChatInput, UUID } from "../chat/routes.js";
import { listMessages } from "../chat/repository.js";
import { runChatTurn, type ChatServiceDeps } from "../chat/service.js";
import { getClientBySiteKey, type Client } from "../clients/repository.js";
import { publicSettings } from "../clients/settings.js";
import { RateLimiter } from "../http/rateLimit.js";

type WidgetRequest = Request & { client?: Client };

export function widgetRouter(deps: ChatServiceDeps): Router {
  const { db, config } = deps;
  const router = Router();
  const perIp = new RateLimiter(config.rateLimitPerIp?.max ?? 30, config.rateLimitPerIp?.windowMs ?? 600_000);
  const perSite = new RateLimiter(config.rateLimitPerSite?.max ?? 600, config.rateLimitPerSite?.windowMs ?? 3_600_000);

  // Find the client, then answer CORS for its allowed websites.
  router.use("/widget/:siteKey", async (req: WidgetRequest, res: Response, next: NextFunction) => {
    const origin = req.get("origin");
    let client: Client | null;
    try {
      client = await getClientBySiteKey(db, String(req.params.siteKey));
    } catch (err) {
      console.error("Database error loading a client:", err);
      res.status(503).json({ detail: "Database unavailable" });
      return;
    }
    if (!client) {
      if (origin) res.set("access-control-allow-origin", origin);
      res.status(404).json({ detail: "Unknown site key" });
      return;
    }
    if (origin) {
      const allowed = client.allowedOrigins.length === 0 || client.allowedOrigins.includes(origin);
      // Our own server (the demo pages, the admin preview) is always allowed.
      const self = `${req.protocol}://${req.get("host")}`;
      if (!allowed && origin !== self && origin !== config.publicUrl) {
        res.status(403).json({ detail: "This website is not allowed to use this chat" });
        return;
      }
      res.set({
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "600",
        vary: "origin",
      });
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    req.client = client;
    next();
  });

  router.get("/widget/:siteKey/config", (req: WidgetRequest, res: Response) => {
    const c = req.client!;
    res.set("cache-control", "public, max-age=60");
    res.json({ ...publicSettings(c.name, c.isDemo, c.settings), active: c.active });
  });

  router.post("/widget/:siteKey/chat", async (req: WidgetRequest, res: Response) => {
    const client = req.client!;
    const ip = req.ip ?? "unknown";
    for (const [limiter, key] of [[perIp, `${client.id}:${ip}`], [perSite, client.id]] as const) {
      const r = limiter.hit(key);
      if (!r.ok) {
        res.set("retry-after", String(r.retryAfter));
        res.status(429).json({ detail: "Too many messages, please wait a little", code: "rate_limited" });
        return;
      }
    }
    const input = parseChatInput(req.body);
    if ("error" in input) {
      res.status(422).json({ detail: input.error });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const pageUrl = typeof body.pageUrl === "string" && /^https?:\/\//.test(body.pageUrl)
      ? body.pageUrl.slice(0, 500)
      : null;
    const result = await runChatTurn(deps, { client, ...input, pageUrl });
    if (result.body.code === "budget" || result.body.code === "offline") {
      result.body.fallbackContact = client.settings.fallbackContact;
    }
    res.status(result.status).json(result.body);
  });

  router.get("/widget/:siteKey/conversations/:id/messages", async (req: WidgetRequest, res: Response) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    try {
      const messages = await listMessages(db, id, req.client!.id);
      if (!messages) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      res.json({ conversationId: id, messages });
    } catch (err) {
      console.error("Database error loading a conversation:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });

  return router;
}
