import express, { type Request, type Response } from "express";
import { chatRouter } from "./chat/routes.js";
import type { Config } from "./config.js";
import type { Pool } from "./db/pool.js";
import type { JobQueue } from "./jobs/jobQueue.js";
import { knowledgeRouter } from "./knowledge/routes.js";
import { leadsRouter } from "./leads/routes.js";

export interface AppDeps {
  config: Config;
  // The connection pool (2.3). The chat routes save and load through it (2.4).
  db: Pool;
  // Injected so tests can fake the AI service without a network.
  fetch?: typeof fetch;
  // The job queue (Redis when REDIS_URL is set, 5.5); PostgreSQL if left out.
  queue?: JobQueue;
}

export function createApp({ config, db, fetch: fetchFn = fetch, queue }: AppDeps) {
  const app = express();
  // Uploads have their own, bigger limit (knowledge/routes.ts).
  const json = express.json({ limit: "1mb" });
  app.use((req, res, next) => (req.path === "/api/documents" && req.method === "POST" ? next() : json(req, res, next)));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // POST /api/chat (and, from 2.7, reading a saved chat): src/chat/routes.ts.
  app.use("/api", chatRouter({ config, db, fetch: fetchFn }));
  // Leads and ending a chat (Phase 4).
  app.use("/api", leadsRouter({ config, db, queue }));
  // Knowledge base (Phase 5).
  app.use("/api", knowledgeRouter({ config, db, fetch: fetchFn, queue }));

  return app;
}
