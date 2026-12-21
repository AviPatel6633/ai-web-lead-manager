// 10.3 Latency budget: each reply's wait is saved, and p50/p95 are compared with
// the targets. Real PostgreSQL; services/ai is a fake fetch.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { latencyReport } from "../../src/analytics/latency.js";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused" };
const BUDGET = { firstTokenMs: 1500, replyMs: 4000 };

beforeAll(async () => {
  db = await freshDatabase("latency");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate conversations, messages, llm_calls restart identity cascade");
});

const USAGE = { task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0, latency_ms: 900, time_to_first_token_ms: 300 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Streams "Hel" + "lo!" with a pause before each piece.
const streaming = (async () => {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(c) {
      await sleep(40);
      c.enqueue(enc.encode(`event: delta\ndata: {"text":"Hel"}\n\n`));
      await sleep(40);
      c.enqueue(enc.encode(`event: delta\ndata: {"text":"lo!"}\n\nevent: done\ndata: ${JSON.stringify({ reply: "Hello!", usage: [USAGE] })}\n\n`));
      c.close();
    },
  });
  return new Response(body);
}) as unknown as typeof fetch;

describe("latency budget (10.3)", () => {
  it("saves how long the visitor waited for the first words and the whole reply", async () => {
    const res = await request(createApp({ config, db: pool, fetch: streaming })).post("/api/chat/stream").send({ message: "Hi" });
    expect(res.text).toContain("event: done");
    const m = await pool.query("select first_token_ms, response_ms, from_cache from messages where role = 'assistant'");
    const { first_token_ms, response_ms, from_cache } = m.rows[0];
    expect(first_token_ms).toBeGreaterThanOrEqual(35);
    expect(response_ms).toBeGreaterThanOrEqual(first_token_ms + 35);
    expect(from_cache).toBe(false);
  });

  it("reports p50 and p95 against the budget", async () => {
    const conv = await pool.query("insert into conversations default values returning id");
    const id = conv.rows[0].id;
    // 20 replies: first words at 100..2000 ms, whole reply 3x that.
    for (let i = 1; i <= 20; i++) {
      await pool.query(
        "insert into messages (conversation_id, role, content, tokens, first_token_ms, response_ms, from_cache) values ($1, 'assistant', 'x', 1, $2, $3, $4)",
        [id, i * 100, i * 300, i === 1],
      );
      await pool.query(
        "insert into llm_calls (conversation_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, time_to_first_token_ms) values ($1, 'chat', 'm', 1, 1, 0, $2, $3)",
        [id, i * 200, i * 50],
      );
    }
    const r = await latencyReport(pool, 7, BUDGET);
    expect(r.firstToken).toEqual({ count: 20, p50: 1050, p95: 1905, withinBudget: false });
    expect(r.reply).toEqual({ count: 20, p50: 3150, p95: 5715, withinBudget: false });
    expect(r.fromCache).toBe(1);
    expect(r.byTask).toEqual([{ task: "chat", count: 20, p50: 2100, p95: 3810, ttftP95: 953 }]);
    expect((await latencyReport(pool, 7, { firstTokenMs: 2000, replyMs: 6000 })).reply.withinBudget).toBe(true);
  });

  it("has nothing to judge with no replies", async () => {
    const r = await latencyReport(pool, 7, BUDGET);
    expect(r.reply).toEqual({ count: 0, p50: null, p95: null, withinBudget: null });
  });
});
