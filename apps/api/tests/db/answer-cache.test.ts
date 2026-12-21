// 10.2 FAQ answer cache: a repeated first question is answered from the cache,
// with no LLM call. Real PostgreSQL + pgvector; services/ai is a fake fetch.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cacheableQuestion, normalizeQuestion } from "../../src/chat/answerCache.js";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { DEFAULT_ORG_ID } from "../../src/orgs/constants.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused", adminToken: "admin",
};

beforeAll(async () => {
  db = await freshDatabase("answer_cache");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate answer_cache, documents, chunks, conversations, messages, llm_calls restart identity cascade");
  await pool.query(`update organizations set features = '{"answerCache": true}', settings = '{}' where id = $1`, [DEFAULT_ORG_ID]);
});

const axis = (i: number) => Array.from({ length: 1024 }, (_, n) => (n === i ? 1 : 0));
const CHAT_USAGE = { task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0.001, latency_ms: 1 };

// Every question embeds along the axis given by its first word ("Delivery..." vs "Hours...").
function aiFake(reply = "Yes, we deliver across Gujarat.", extra: Record<string, unknown> = {}) {
  return vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init.body));
    if (path === "/embed") {
      const first = String(body.texts[0]).toLowerCase();
      return Response.json({ vectors: [axis(first.startsWith("hours") ? 1 : 0)], usage: [] });
    }
    if (path === "/chat") return Response.json({ reply, usage: [CHAT_USAGE], ...extra });
    if (path === "/chat/stream") {
      const done = { reply, usage: [CHAT_USAGE] };
      return new Response(`event: delta\ndata: ${JSON.stringify({ text: reply })}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`);
    }
    throw new Error(`unexpected ${path}`);
  }) as unknown as typeof fetch & { mock: { calls: [string, RequestInit][] } };
}

const chatCalls = (f: { mock: { calls: [string, RequestInit][] } }) =>
  f.mock.calls.filter(([url]) => new URL(url).pathname.startsWith("/chat")).length;

async function ask(fetchFn: typeof fetch, message: string, conversationId?: string) {
  const res = await request(createApp({ config, db: pool, fetch: fetchFn }))
    .post("/api/chat").send(conversationId ? { message, conversationId } : { message });
  expect(res.status).toBe(200);
  return res.body as { conversationId: string; reply: string };
}

describe("questions", () => {
  it("normalizes case, spaces and end punctuation", () => {
    expect(normalizeQuestion("  Do you   DELIVER to Surat?? ")).toBe("do you deliver to surat");
  });
  it("never caches questions with contact details", () => {
    expect(cacheableQuestion("Do you deliver to Surat?")).toBe(true);
    expect(cacheableQuestion("Call me on 98765 43210")).toBe(false);
    expect(cacheableQuestion("I'm asha@cakes.example")).toBe(false);
    expect(cacheableQuestion("ok")).toBe(false);
  });
});

describe("FAQ answer cache (10.2)", () => {
  it("answers a repeated first question from the cache, with no LLM call", async () => {
    const fetchFn = aiFake();
    const first = await ask(fetchFn, "Do you deliver to Surat?");
    expect(chatCalls(fetchFn)).toBe(1);
    const again = await ask(fetchFn, "do you deliver to surat");
    expect(again.reply).toBe(first.reply);
    expect(chatCalls(fetchFn)).toBe(1);
    expect(again.conversationId).not.toBe(first.conversationId);
    // The cached reply is saved in its conversation like any other.
    const saved = await pool.query("select role, content from messages where conversation_id = $1 order by created_at", [again.conversationId]);
    expect(saved.rows.map((r) => r.role)).toEqual(["user", "assistant"]);
    expect((await pool.query("select hits from answer_cache")).rows).toEqual([{ hits: 1 }]);
    const calls = await pool.query("select count(*)::int as n from llm_calls where conversation_id = $1 and task = 'chat'", [again.conversationId]);
    expect(calls.rows[0].n).toBe(0);
  });

  it("matches a question close in meaning, but not a different one", async () => {
    const fetchFn = aiFake();
    await ask(fetchFn, "Delivery to Surat possible?");
    await ask(fetchFn, "Delivering to Surat, can you?"); // same embedding axis: similarity 1
    expect(chatCalls(fetchFn)).toBe(1);
    await ask(fetchFn, "Hours on Sunday?"); // another axis: similarity 0
    expect(chatCalls(fetchFn)).toBe(2);
  });

  it("only caches a chat's first question", async () => {
    const fetchFn = aiFake();
    const first = await ask(fetchFn, "Do you deliver to Surat?");
    await ask(fetchFn, "And to Vadodara?", first.conversationId);
    expect((await pool.query("select question from answer_cache")).rows).toEqual([{ question: "Do you deliver to Surat?" }]);
  });

  it("never stores an answer the guardrails flagged", async () => {
    const fetchFn = aiFake("Sorry, I can't help with that.", { safety: [{ kind: "output_flagged", detail: {} }] });
    await ask(fetchFn, "Do you deliver to Surat?");
    expect((await pool.query("select count(*)::int as n from answer_cache")).rows[0].n).toBe(0);
  });

  it("forgets answers when the business profile or its documents change", async () => {
    const fetchFn = aiFake();
    await ask(fetchFn, "Do you deliver to Surat?");
    await pool.query(`update organizations set settings = '{"about": "Now in Surat too"}' where id = $1`, [DEFAULT_ORG_ID]);
    expect((await pool.query("select count(*)::int as n from answer_cache")).rows[0].n).toBe(0);
    await ask(fetchFn, "Do you deliver to Surat?");
    await pool.query(
      `insert into documents (title, filename, source_type, storage_path, content_hash, org_id)
       values ('Delivery', 'd.md', 'markdown', '/tmp/d.md', 'abc', $1)`,
      [DEFAULT_ORG_ID],
    );
    expect((await pool.query("select count(*)::int as n from answer_cache")).rows[0].n).toBe(0);
  });

  it("is off unless the business turns it on, and expires", async () => {
    await pool.query(`update organizations set features = '{}' where id = $1`, [DEFAULT_ORG_ID]);
    const fetchFn = aiFake();
    await ask(fetchFn, "Do you deliver to Surat?");
    expect((await pool.query("select count(*)::int as n from answer_cache")).rows[0].n).toBe(0);
    await pool.query(`update organizations set features = '{"answerCache": true}' where id = $1`, [DEFAULT_ORG_ID]);
    await ask(fetchFn, "Do you deliver to Surat?");
    await pool.query("update answer_cache set expires_at = now() - interval '1 minute'");
    await ask(fetchFn, "Do you deliver to Surat?");
    expect(chatCalls(fetchFn)).toBe(3);
  });

  it("streams a cached answer as one piece", async () => {
    const fetchFn = aiFake();
    await ask(fetchFn, "Do you deliver to Surat?");
    const res = await request(createApp({ config, db: pool, fetch: fetchFn }))
      .post("/api/chat/stream").send({ message: "Do you deliver to Surat?" });
    expect(res.text).toContain(`event: delta\ndata: {"text":"Yes, we deliver across Gujarat."}`);
    expect(res.text).toContain("event: done");
    expect(chatCalls(fetchFn)).toBe(1);
  });
});

describe("Usage page", () => {
  it("counts saved answers and reuses for the business only", async () => {
    const fetchFn = aiFake();
    await ask(fetchFn, "Do you deliver to Surat?");
    await ask(fetchFn, "Do you deliver to Surat?");
    const { hashPassword } = await import("../../src/auth/password.js");
    await pool.query("truncate users, sessions, memberships restart identity cascade");
    const u = await pool.query("insert into users (email, name, password_hash) values ('o@x.example', 'O', $1) returning id", [await hashPassword("correct horse battery")]);
    await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [DEFAULT_ORG_ID, u.rows[0].id]);
    const agent = request.agent(createApp({ config, db: pool, fetch: fetchFn }));
    const header = { "x-requested-with": "lead-manager" };
    expect((await agent.post("/api/auth/login").set(header).send({ email: "o@x.example", password: "correct horse battery" })).status).toBe(204);
    const usage = await agent.get("/api/app/usage");
    expect(usage.body.answerCache).toEqual({ answers: 1, reused: 1 });
  });
});
