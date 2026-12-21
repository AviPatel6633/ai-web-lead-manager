// Tracing (8.4): a chat turn makes a span, sends its trace to services/ai in the
// traceparent header, and saves the trace id on its LLM calls.
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { initTracing, withSpan } from "../../src/telemetry/tracing.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const exporter = new InMemorySpanExporter();
const config: Config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused" };

beforeAll(async () => {
  initTracing("test", new SimpleSpanProcessor(exporter));
  db = await freshDatabase("tracing");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});

describe("tracing (8.4)", () => {
  it("traces a chat turn end to end and links its LLM calls to the trace", async () => {
    const headers: Array<Record<string, string>> = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      headers.push(init.headers as Record<string, string>);
      return new Response(JSON.stringify({
        reply: "Hi!",
        usage: [{ task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0, latency_ms: 1 }],
      }), { status: 200 });
    }) as typeof fetch;
    const app = createApp({ config, db: pool, fetch: fetchFn, limiter: new MemoryLimiter() });
    const res = await request(app).post("/api/chat").send({ message: "Hello" });
    expect(res.status).toBe(200);

    const span = exporter.getFinishedSpans().find((s) => s.name === "chat turn")!;
    expect(span).toBeTruthy();
    expect(span.attributes).toMatchObject({ "conversation.id": res.body.conversationId, "http.response.status_code": 200 });
    const traceId = span.spanContext().traceId;
    expect(headers[0]!.traceparent).toMatch(new RegExp(`^00-${traceId}-[0-9a-f]{16}-01$`));
    const saved = await pool.query("select trace_id from llm_calls");
    expect(saved.rows).toEqual([{ trace_id: traceId }]);
  });

  it("records a failed step as an error span", async () => {
    await expect(withSpan("job test", {}, async () => {
      throw new Error("boom");
    })).rejects.toThrow("boom");
    const span = exporter.getFinishedSpans().find((s) => s.name === "job test")!;
    expect(span.status.code).toBe(2);
    expect(span.events[0]!.name).toBe("exception");
  });
});
