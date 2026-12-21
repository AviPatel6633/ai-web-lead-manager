import express, { type Request, type Response } from "express";
import { chatRouter } from "./chat/routes.js";
import type { Config } from "./config.js";
import type { Pool } from "./db/pool.js";
import { leadsRouter } from "./leads/routes.js";

export interface AppDeps {
  config: Config;
  // The connection pool (2.3). The chat routes save and load through it (2.4).
  db: Pool;
  // Injected so tests can fake the AI service without a network.
  fetch?: typeof fetch;
}

export function createApp({ config, db, fetch: fetchFn = fetch }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // POST /api/chat (and, from 2.7, reading a saved chat): src/chat/routes.ts.
  app.use("/api", chatRouter({ config, db, fetch: fetchFn }));
  // Leads and ending a chat (Phase 4).
  app.use("/api", leadsRouter({ config, db }));

  return app;
}
