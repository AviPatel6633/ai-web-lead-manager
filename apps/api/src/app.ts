import express, { type Request, type Response } from "express";
import { chatRouter } from "./chat/routes.js";
import type { Config } from "./config.js";
import type { Pool } from "./db/pool.js";
import type { JobQueue } from "./jobs/jobQueue.js";
import { knowledgeRouter } from "./knowledge/routes.js";
import { leadsRouter } from "./leads/routes.js";
import { MemoryLimiter, type Limiter } from "./security/rateLimit.js";
import { publicRouter } from "./websites/public.js";
import { websitesRouter } from "./websites/routes.js";
import { authRouter } from "./auth/routes.js";
import { adminRouter } from "./orgs/adminRoutes.js";
import { dashboardRouter } from "./orgs/dashboardRoutes.js";
import { agentInternalRouter } from "./agent/internalRoutes.js";
import { integrationCallbackRouter } from "./integrations/routes.js";

export interface AppDeps {
  config: Config;
  // The connection pool (2.3). The chat routes save and load through it (2.4).
  db: Pool;
  // Injected so tests can fake the AI service without a network.
  fetch?: typeof fetch;
  // The job queue (Redis when REDIS_URL is set, 5.5); PostgreSQL if left out.
  queue?: JobQueue;
  // Rate limits (6.5): Redis when REDIS_URL is set; in memory if left out.
  limiter?: Limiter;
  // Tests replace the webhook address check, which resolves DNS (9.7).
  checkWebhookUrl?: (url: string) => Promise<string | null>;
}

export function createApp({ config, db, fetch: fetchFn = fetch, queue, limiter = new MemoryLimiter(), checkWebhookUrl }: AppDeps) {
  const app = express();
  if (config.trustProxy) app.set("trust proxy", 1);
  // Uploads have their own, bigger limits (knowledge/routes.ts, chat/attachments.ts).
  const json = express.json({ limit: "1mb" });
  const isUpload = (req: Request) =>
    req.method === "POST" &&
    (req.path === "/api/documents" || req.path === "/api/app/documents" || req.path.endsWith("/attachments"));
  app.use((req, res, next) => (isUpload(req) ? next() : json(req, res, next)));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // The widget's public API, per site key (Phase 6).
  app.use("/api/public/:siteKey", publicRouter({ config, db, fetch: fetchFn, queue, limiter }));
  app.use("/api", websitesRouter({ config, db }));

  // Phase 7: sign-in, the customer dashboard and the super-admin panel.
  app.use("/api/auth", authRouter({ config, db, limiter }));
  app.use("/api/app", dashboardRouter({ config, db, queue, fetch: fetchFn, checkWebhookUrl }));
  app.use("/api", agentInternalRouter({ config, db }));
  app.use("/api", integrationCallbackRouter({ config, db, fetch: fetchFn, queue }));
  app.use("/api/admin", adminRouter({ config, db }));

  // POST /api/chat (and, from 2.7, reading a saved chat): src/chat/routes.ts.
  // The internal chat page; DEV_CHAT=false turns it off in production.
  if (config.devChat !== false) app.use("/api", chatRouter({ config, db, fetch: fetchFn }));
  // Leads and ending a chat (Phase 4).
  app.use("/api", leadsRouter({ config, db, queue }));
  // Knowledge base (Phase 5).
  app.use("/api", knowledgeRouter({ config, db, fetch: fetchFn, queue }));

  return app;
}
