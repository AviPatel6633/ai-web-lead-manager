import express, { type Request, type Response } from "express";
import type { Config } from "./config.js";
import type { Pool } from "./db/pool.js";

export interface AppDeps {
  config: Config;
  // The connection pool (2.3). Routes start using it in 2.4; tests can leave it out.
  db?: Pool;
  // Injected so tests can fake the AI service without a network.
  fetch?: typeof fetch;
}

export function createApp({ config, fetch: fetchFn = fetch }: AppDeps) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  // Proxy to the AI service. Validation lives in services/ai (schemas.py),
  // so its 422 / 502 / 503 answers are passed back to the caller unchanged.
  app.post("/api/chat", async (req: Request, res: Response) => {
    let upstream: globalThis.Response;
    try {
      upstream = await fetchFn(`${config.aiServiceUrl}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ messages: req.body?.messages }),
        signal: AbortSignal.timeout(config.aiServiceTimeoutMs),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        console.error(`AI service timed out after ${config.aiServiceTimeoutMs} ms`);
        res.status(504).json({ detail: "AI service timed out" });
        return;
      }
      console.error("AI service unreachable:", err);
      res.status(502).json({ detail: "AI service unavailable" });
      return;
    }

    let body: unknown;
    try {
      body = await upstream.json();
    } catch {
      console.error(`AI service returned non-JSON (status ${upstream.status})`);
      res.status(502).json({ detail: "AI service returned an invalid response" });
      return;
    }
    // The web shows visitors a friendly message, so the real reason is only visible here.
    if (upstream.status >= 500) {
      console.error(`AI service returned ${upstream.status}:`, body);
    }
    res.status(upstream.status).json(body);
  });

  return app;
}
