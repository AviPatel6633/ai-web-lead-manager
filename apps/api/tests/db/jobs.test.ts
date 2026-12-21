// The job queue, the worker and lead extraction (4.11), on a real PostgreSQL.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { endIdleConversations, runOnce } from "../../src/jobs/worker.js";
import { claim, complete, enqueue, fail, retryDelayMs } from "../../src/jobs/queue.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

const config: Config = {
  port: 0,
  aiServiceUrl: "http://ai.test",
  aiServiceTimeoutMs: 1_000,
  databaseUrl: "unused",
  adminToken: "secret-token",
};

let db: TestDatabase;
let pool: Pool;
beforeAll(async () => {
  db = await freshDatabase("jobs");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate conversations, messages, llm_calls, leads, jobs restart identity cascade");
});

const LEAD = {
  name: "Asha", company: null, email: "asha@candle.co", phone: null, need: "An online shop",
  budget: "about 2 lakh", timeline: null, intent: "high", confidence: 0.9,
  source_quotes: { name: "I'm Asha" }, score: 83, score_reasons: ["+30 Left an email or phone number"],
  summary: "Asha wants a shop.", reasoning: "Gave contact details.", prompt_version: "extraction@v1",
};
const USAGE = [
  { task: "extraction", provider: "anthropic", model: "claude-haiku-5-5", input_tokens: 500, output_tokens: 80, cost_usd: 0.00009, latency_ms: 900, prompt_version: "extraction@v1" },
  { task: "lead_summary", provider: "anthropic", model: "claude-haiku-5-5", input_tokens: 600, output_tokens: 60, cost_usd: 0.00009, latency_ms: 700, prompt_version: "lead_summary@v1" },
];

function aiFetch(status = 200, body: unknown = { lead: LEAD, usage: USAGE }) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

async function chatWithMessages(minutesAgo: number): Promise<string> {
  const c = await pool.query<{ id: string }>(
    "insert into conversations (updated_at) values (now() - ($1::int * interval '1 minute')) returning id",
    [minutesAgo],
  );
  const id = c.rows[0]!.id;
  await pool.query(
    "insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'I am Asha, asha@candle.co', 7), ($1, 'assistant', 'Thanks!', 3)",
    [id],
  );
  return id;
}

describe("queue", () => {
  it("does not queue the same work twice while it waits", async () => {
    expect(await enqueue(pool, "extract_lead", { conversationId: "x" }, { dedupeKey: "x" })).not.toBeNull();
    expect(await enqueue(pool, "extract_lead", { conversationId: "x" }, { dedupeKey: "x" })).toBeNull();
  });

  it("claims each job once, and a finished job frees its key", async () => {
    await enqueue(pool, "extract_lead", { conversationId: "x" }, { dedupeKey: "x" });
    const job = await claim(pool);
    expect(job?.attempts).toBe(1);
    expect(await claim(pool)).toBeNull();
    await complete(pool, job!.id);
    expect(await enqueue(pool, "extract_lead", { conversationId: "x" }, { dedupeKey: "x" })).not.toBeNull();
  });

  it("retries with backoff, then gives up after max attempts", async () => {
    await enqueue(pool, "extract_lead", {}, { maxAttempts: 2 });
    const first = await claim(pool);
    expect(await fail(pool, first!, new Error("boom"))).toBe("retry");
    expect(await claim(pool)).toBeNull(); // waiting for run_after
    await pool.query("update jobs set run_after = now()");
    const second = await claim(pool);
    expect(await fail(pool, second!, new Error("boom again"))).toBe("failed");
    const row = await pool.query("select status, last_error from jobs");
    expect(row.rows[0]).toEqual({ status: "failed", last_error: "boom again" });
  });

  it("backs off exponentially, capped at an hour", () => {
    expect([1, 2, 3].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000]);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });
});

describe("worker", () => {
  it("ends quiet chats only, and queues their extraction", async () => {
    const quiet = await chatWithMessages(30);
    await chatWithMessages(1);
    const deps = { config, db: pool, fetch: aiFetch() };
    expect(await endIdleConversations(deps, 10)).toBe(1);
    const jobs = await pool.query("select kind, payload from jobs");
    expect(jobs.rows).toEqual([{ kind: "extract_lead", payload: { conversationId: quiet } }]);
  });

  it("extracts the lead and saves it with its LLM calls", async () => {
    const id = await chatWithMessages(30);
    const fetchFn = aiFetch();
    expect(await runOnce({ config, db: pool, fetch: fetchFn }, { idleMinutes: 10 })).toBe(1);
    const sent = JSON.parse((fetchFn as any).mock.calls[0][1].body);
    expect(sent.messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
    const lead = await pool.query("select conversation_id, name, score, intent, status, source_quotes from leads");
    expect(lead.rows).toEqual([{ conversation_id: id, name: "Asha", score: 83, intent: "high", status: "new", source_quotes: { name: "I'm Asha" } }]);
    const calls = await pool.query("select task, prompt_version, message_id from llm_calls order by id");
    expect(calls.rows).toEqual([
      { task: "extraction", prompt_version: "extraction@v1", message_id: null },
      { task: "lead_summary", prompt_version: "lead_summary@v1", message_id: null },
    ]);
    expect((await pool.query("select status from jobs")).rows[0].status).toBe("done");
  });

  it("re-extraction updates the lead but keeps the status a salesperson set", async () => {
    const id = await chatWithMessages(30);
    await runOnce({ config, db: pool, fetch: aiFetch() }, { idleMinutes: 10 });
    await pool.query("update leads set status = 'contacted'");
    await pool.query("update conversations set status = 'open', updated_at = now() - interval '1 hour' where id = $1", [id]);
    await runOnce({ config, db: pool, fetch: aiFetch(200, { lead: { ...LEAD, score: 90 }, usage: [] }) }, { idleMinutes: 10 });
    expect((await pool.query("select score, status from leads")).rows).toEqual([{ score: 90, status: "contacted" }]);
  });

  it("a failing AI service leaves the job to retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await chatWithMessages(30);
    await runOnce({ config, db: pool, fetch: aiFetch(502, { detail: "LLM request failed" }) }, { idleMinutes: 10 });
    const job = await pool.query("select status, attempts, last_error from jobs");
    expect(job.rows[0]).toMatchObject({ status: "queued", attempts: 1 });
    expect(job.rows[0].last_error).toContain("502");
    expect((await pool.query("select count(*)::int n from leads")).rows[0].n).toBe(0);
  });

  it("an invalid lead from the AI service is an error, not a saved lead", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await chatWithMessages(30);
    await runOnce({ config, db: pool, fetch: aiFetch(200, { lead: { ...LEAD, intent: "hot" }, usage: [] }) }, { idleMinutes: 10 });
    expect((await pool.query("select count(*)::int n from leads")).rows[0].n).toBe(0);
  });

  it("a new visitor message reopens an ended chat", async () => {
    const app = createApp({ config, db: pool, fetch: aiFetch(200, { reply: "Hi", usage: [] }) });
    const id = await chatWithMessages(30);
    await pool.query("update conversations set status = 'ended' where id = $1", [id]);
    await request(app).post("/api/chat").send({ conversationId: id, message: "One more thing" });
    expect((await pool.query("select status from conversations")).rows[0].status).toBe("open");
  });
});

describe("lead endpoints", () => {
  it("POST /api/conversations/:id/end ends the chat and queues extraction", async () => {
    const id = await chatWithMessages(0);
    const app = createApp({ config, db: pool, fetch: aiFetch() });
    const res = await request(app).post(`/api/conversations/${id}/end`);
    expect(res.status).toBe(202);
    expect((await pool.query("select kind from jobs")).rows).toEqual([{ kind: "extract_lead" }]);
    expect((await request(app).post("/api/conversations/6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6/end")).status).toBe(404);
  });

  it("GET /api/leads needs the admin token", async () => {
    await chatWithMessages(30);
    await runOnce({ config, db: pool, fetch: aiFetch() }, { idleMinutes: 10 });
    const app = createApp({ config, db: pool, fetch: aiFetch() });
    expect((await request(app).get("/api/leads")).status).toBe(401);
    const ok = await request(app).get("/api/leads").set("authorization", "Bearer secret-token");
    expect(ok.status).toBe(200);
    expect(ok.body.leads[0]).toMatchObject({ name: "Asha", score: 83, confidence: 0.9 });
    const off = createApp({ config: { ...config, adminToken: "" }, db: pool, fetch: aiFetch() });
    expect((await request(off).get("/api/leads")).status).toBe(404);
  });
});

describe("nightly re-scoring (4.14)", () => {
  function routed(routes: Record<string, unknown>) {
    return vi.fn(async (url: string) => {
      const path = new URL(url).pathname;
      if (!(path in routes)) throw new Error(`unexpected ${path}`);
      return new Response(JSON.stringify(routes[path]), { status: 200 });
    }) as unknown as typeof fetch;
  }

  it("schedules one batch a day, in the chosen hour only", async () => {
    const deps = { config, db: pool, fetch: routed({}) };
    const { maybeScheduleRescore } = await import("../../src/jobs/worker.js");
    expect(await maybeScheduleRescore(deps, 21, new Date("2026-12-21T10:00:00Z"))).toBe(false);
    expect(await maybeScheduleRescore(deps, 21, new Date("2026-12-21T21:05:00Z"))).toBe(true);
    expect(await maybeScheduleRescore(deps, 21, new Date("2026-12-21T21:30:00Z"))).toBe(false);
    expect(await maybeScheduleRescore(deps, -1, new Date("2026-12-21T21:30:00Z"))).toBe(false);
  });

  it("re-extracts stale leads by batch, keeps the brief, and waits while the batch runs", async () => {
    const id = await chatWithMessages(30);
    await runOnce({ config, db: pool, fetch: aiFetch() }, { idleMinutes: 10 });
    await pool.query("update leads set prompt_version = 'extraction@v0'");

    const submit = routed({ "/prompts": { extraction: "extraction@v1" }, "/batch/extract": { batch_id: "b1" } });
    await enqueue(pool, "rescore_batch", {});
    await runOnce({ config, db: pool, fetch: submit }, { idleMinutes: 10 });
    const collect = await pool.query("select payload from jobs where kind = 'collect_batch'");
    expect(collect.rows[0].payload).toEqual({ batchId: "b1", conversationIds: [id] });

    await pool.query("update jobs set run_after = now() where kind = 'collect_batch'");
    await runOnce({ config, db: pool, fetch: routed({ "/batch/collect": { status: "in_progress", leads: [] } }) }, { idleMinutes: 10 });
    expect((await pool.query("select count(*)::int n from jobs where kind = 'collect_batch' and status = 'queued'")).rows[0].n).toBe(1);

    await pool.query("update jobs set run_after = now() where kind = 'collect_batch'");
    const done = routed({
      "/batch/collect": {
        status: "ended",
        leads: [{ custom_id: id, lead: { ...LEAD, score: 95, summary: "", reasoning: "" }, error: null, usage: { ...USAGE[0], cost_usd: 0.00004 } }],
      },
    });
    await runOnce({ config, db: pool, fetch: done }, { idleMinutes: 10 });
    const lead = await pool.query("select score, prompt_version, summary from leads");
    expect(lead.rows).toEqual([{ score: 95, prompt_version: "extraction@v1", summary: "Asha wants a shop." }]);
  });
});
