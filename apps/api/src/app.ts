import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { adminRouter } from "./admin/routes.js";
import { createAlerter, type Alerter } from "./alerts/send.js";
import { chatRouter } from "./chat/routes.js";
import type { Config } from "./config.js";
import type { Pool } from "./db/pool.js";
import { RateLimiter } from "./http/rateLimit.js";
import { LeadWorker } from "./leads/worker.js";
import { widgetRouter } from "./widget/routes.js";

export interface AppDeps {
  config: Config;
  // The connection pool (2.3). The chat routes save and load through it (2.4).
  db: Pool;
  // Injected so tests can fake the AI service without a network.
  fetch?: typeof fetch;
  // Injected so tests can see alerts without sending email.
  alerter?: Alerter;
}

// apps/api, from src/ or dist/: relative STATIC_DIR paths start here.
const API_DIR = fileURLToPath(new URL("../", import.meta.url));

export function createApp({ config, db, fetch: fetchFn = fetch, alerter }: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  if (config.trustProxy) app.set("trust proxy", 1);
  app.use(express.json({ limit: "1mb" }));

  const leads = new LeadWorker({ config, db, fetch: fetchFn, alerter: alerter ?? createAlerter(config, fetchFn) });
  const chatDeps = { config, db, fetch: fetchFn, afterReply: (id: string) => leads.enqueue(id) };

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // The dev chat page: POST /api/chat and GET /api/conversations/:id/messages.
  // It has no client and so no budget: switched off in production (DEV_CHAT=false),
  // and rate-limited per IP like the widget.
  if (config.devChat !== false) {
    const devLimit = new RateLimiter(config.rateLimitPerIp?.max ?? 30, config.rateLimitPerIp?.windowMs ?? 600_000);
    app.post("/api/chat", (req: Request, res: Response, next: NextFunction) => {
      const r = devLimit.hit(req.ip ?? "unknown");
      if (r.ok) return next();
      res.set("retry-after", String(r.retryAfter));
      res.status(429).json({ detail: "Too many messages, please wait a little" });
    });
    app.use("/api", chatRouter(chatDeps));
  }
  // The embeddable widget, per client site key.
  app.use("/api", widgetRouter(chatDeps));
  // The admin page's API.
  app.use("/api", adminRouter({ config, db }));

  app.use("/api", (_req: Request, res: Response) => {
    res.status(404).json({ detail: "Not found" });
  });

  // The built web app: /widget.js, /admin, /demo/... (production, or after `npm run build` in apps/web).
  if (config.staticDir) {
    const dir = resolve(API_DIR, config.staticDir);
    if (!existsSync(dir)) {
      console.warn(`STATIC_DIR ${dir} does not exist: run \`npm run build\` in apps/web, or unset STATIC_DIR`);
    } else {
      app.get("/widget.js", (_req, res, next) => {
        // Any website may load the script; it only talks to its own site key.
        res.set({ "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
        next();
      });
      // Without the dev chat, the home page is the demo index.
      if (config.devChat === false) app.get("/", (_req, res) => res.redirect("/demo/"));
      app.get(["/admin", "/admin/"], (_req, res) => res.sendFile(resolve(dir, "admin.html")));
      app.get(["/demo", "/demo/"], (_req, res) => res.sendFile(resolve(dir, "demo/index.html")));
      app.use(express.static(dir, { extensions: ["html"], index: "index.html" }));
    }
  }

  // Bad JSON and other body errors: a clean 400 instead of an HTML stack trace.
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error("Unexpected error:", err);
    res.status(status).json({ detail: status === 500 ? "Internal error" : "Bad request" });
  });

  return Object.assign(app, { leads });
}
