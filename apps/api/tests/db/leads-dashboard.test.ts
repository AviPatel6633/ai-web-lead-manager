// Phase 8 on the dashboard: lead list and feedback, conversation viewer,
// analytics, cost per qualified lead, and A/B tests. Real PostgreSQL.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { feedbackCases, needKeywords } from "../../src/feedback/export.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused" };
const HEADER = { "x-requested-with": "lead-manager" };
const PASSWORD = "correct horse battery";
let hash: string;
let orgA: string;
let orgB: string;

beforeAll(async () => {
  db = await freshDatabase("leadsdash");
  pool = db.pool;
  await runMigrations(pool);
  hash = await hashPassword(PASSWORD);
});
afterAll(async () => {
  await db.drop();
});

const sent: any[] = [];
const aiFetch = (async (_url: string, init: RequestInit) => {
  sent.push(JSON.parse(String(init.body)));
  return new Response(JSON.stringify({
    reply: "Hello!",
    usage: [{ task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0.01, latency_ms: 1 }],
  }), { status: 200 });
}) as typeof fetch;
const app = () => createApp({ config, db: pool, fetch: aiFetch, limiter: new MemoryLimiter() });

async function signIn(email: string) {
  const agent = request.agent(app());
  expect((await agent.post("/api/auth/login").set(HEADER).send({ email, password: PASSWORD })).status).toBe(204);
  return agent;
}

// A conversation with a lead, its messages and LLM calls.
async function chatWithLead(orgId: string, websiteId: string | null, lead: Record<string, unknown>, calls: Array<[string, string, number]>) {
  const c = await pool.query("insert into conversations (org_id, website_id) values ($1, $2) returning id", [orgId, websiteId]);
  const id = c.rows[0].id;
  await pool.query(
    `insert into messages (conversation_id, role, content, tokens, citations) values
       ($1, 'user', 'I need a shop', 4, null), ($1, 'assistant', 'Cleaning costs Rs 1,500 [1].', 8, '["1"]'), ($1, 'user', 'asha@candle.example', 5, null)`,
    [id],
  );
  for (const [task, model, cost] of calls) {
    await pool.query("insert into llm_calls (conversation_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms, trace_id) values ($1, $2, $3, 10, 5, $4, 900, $5)", [id, task, model, cost, "a".repeat(32)]);
  }
  await pool.query(
    "insert into leads (conversation_id, name, email, need, budget, score, status) values ($1, $2, $3, $4, $5, $6, $7)",
    [id, lead.name ?? null, lead.email ?? null, lead.need ?? null, lead.budget ?? null, lead.score ?? 0, lead.status ?? "new"],
  );
  return id as string;
}

beforeEach(async () => {
  await pool.query(
    `truncate users, sessions, memberships, websites, conversations, messages, llm_calls, leads, documents, chunks, experiments restart identity cascade`,
  );
  await pool.query("delete from organizations where slug <> 'default'");
  orgA = (await pool.query("insert into organizations (name, slug, features) values ('Alpha', 'alpha', '{\"abTests\": true}') returning id")).rows[0].id;
  orgB = (await pool.query("insert into organizations (name, slug) values ('Beta', 'beta') returning id")).rows[0].id;
  for (const [email, org, role] of [["owner@alpha.example", orgA, "owner"], ["vee@alpha.example", orgA, "viewer"], ["bob@beta.example", orgB, "owner"]]) {
    const u = await pool.query("insert into users (email, password_hash) values ($1, $2) returning id", [email, hash]);
    await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, $3)", [org, u.rows[0].id, role]);
  }
});

describe("lead list and feedback (8.1, 8.6)", () => {
  it("lists only this organization's leads, with filters", async () => {
    await chatWithLead(orgA, null, { name: "Asha", need: "online shop", score: 80 }, []);
    await chatWithLead(orgA, null, { name: "Ravi", need: "logo", score: 30, status: "contacted" }, []);
    await chatWithLead(orgB, null, { name: "Secret", score: 99 }, []);
    const agent = await signIn("owner@alpha.example");
    expect((await agent.get("/api/app/leads")).body.leads.map((l: any) => l.name).sort()).toEqual(["Asha", "Ravi"]);
    expect((await agent.get("/api/app/leads?qualified=true")).body.leads.map((l: any) => l.name)).toEqual(["Asha"]);
    expect((await agent.get("/api/app/leads?status=contacted")).body.leads.map((l: any) => l.name)).toEqual(["Ravi"]);
    const search = await agent.get("/api/app/leads?q=SHOP");
    expect(search.body).toMatchObject({ total: 1, leads: [{ name: "Asha" }] });
    expect((await agent.get("/api/app/leads?q=100%25")).body.total).toBe(0); // % is matched literally
  });

  it("saves status, notes, feedback and corrections; a viewer can't", async () => {
    await chatWithLead(orgA, null, { name: "Asha", budget: "2 lakh", score: 80 }, []);
    const owner = await signIn("owner@alpha.example");
    const id = (await owner.get("/api/app/leads")).body.leads[0].id;
    const res = await owner.patch(`/api/app/leads/${id}`).set(HEADER)
      .send({ status: "won", notes: "Called on Monday", feedback: "bad", corrections: { budget: "3 lakh", bogus: "x" }, feedbackNote: "Budget was wrong" });
    expect(res.body).toMatchObject({ status: "won", notes: "Called on Monday", feedback: "bad", corrections: { budget: "3 lakh" } });
    expect((await owner.patch(`/api/app/leads/${id}`).set(HEADER).send({ status: "maybe" })).status).toBe(422);
    const viewer = await signIn("vee@alpha.example");
    expect((await viewer.patch(`/api/app/leads/${id}`).set(HEADER).send({ status: "lost" })).status).toBe(403);
    const other = await signIn("bob@beta.example");
    expect((await other.patch(`/api/app/leads/${id}`).set(HEADER).send({ status: "lost" })).status).toBe(404);
  });
});

describe("feedback becomes eval cases (8.6)", () => {
  it("exports confirmed and corrected leads in the golden-set format, masked on request", async () => {
    await chatWithLead(orgA, null, { name: "Asha", email: "asha@candle.example", need: "online shop for candles", score: 80 }, []);
    const owner = await signIn("owner@alpha.example");
    const id = (await owner.get("/api/app/leads")).body.leads[0].id;
    await owner.patch(`/api/app/leads/${id}`).set(HEADER).send({ feedback: "bad", corrections: { budget: "3 lakh" } });
    const [c] = await feedbackCases(pool, orgA, { redact: false });
    expect(c).toMatchObject({
      intent: ["high", "medium", "low", "none"],
      score_range: [0, 100],
      expected: { name: "Asha", email: "asha@candle.example", budget: "3 lakh", need_keywords: ["online", "shop", "candles"] },
    });
    expect(c!.messages).toHaveLength(3);
    const [masked] = await feedbackCases(pool, orgA, { redact: true });
    expect(masked!.messages[2]!.content).toBe("[email]");
    expect(masked!.expected.email).toBeNull();
    expect(await feedbackCases(pool, orgB, { redact: false })).toEqual([]);
    expect(needKeywords("They want a booking site with reminders")).toEqual(["booking", "site", "reminders"]);
  });
});

describe("conversation viewer (8.2)", () => {
  it("shows the transcript, lead, cited sources, calls and cost", async () => {
    const doc = await pool.query("insert into documents (org_id, filename, title, source_type, storage_path, content_hash, status) values ($1, 'faq.md', 'Bloom FAQ', 'markdown', 'x', 'h', 'ready') returning id", [orgA]);
    await pool.query(`insert into chunks (document_id, ord, heading, content, tokens, embedding) values ($1, 0, 'Prices', 'Cleaning costs Rs 1,500.', 5, array_fill(0, array[1024])::vector)`, [doc.rows[0].id]);
    const id = await chatWithLead(orgA, null, { name: "Asha", score: 70 }, [["chat", "claude-haiku-5-5", 0.002], ["extraction", "claude-haiku-5-5", 0.001]]);
    const agent = await signIn("owner@alpha.example");
    const res = await agent.get(`/api/app/conversations/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.messages.map((m: any) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(res.body.lead).toMatchObject({ name: "Asha", score: 70 });
    expect(res.body.sources).toEqual([{ id: "1", title: "Bloom FAQ", filename: "faq.md", heading: "Prices", excerpt: "Cleaning costs Rs 1,500." }]);
    expect(res.body.calls).toHaveLength(2);
    expect(res.body.costUsd).toBeCloseTo(0.003);
    expect((await (await signIn("bob@beta.example")).get(`/api/app/conversations/${id}`)).status).toBe(404);
  });
});

describe("analytics (8.3, 8.5)", () => {
  it("counts per website, per model and in a funnel, with cost per qualified lead", async () => {
    const w = await pool.query("insert into websites (org_id, name, site_key) values ($1, 'Shop', 'site_shop00000') returning id", [orgA]);
    await chatWithLead(orgA, w.rows[0].id, { score: 80, status: "won" }, [["chat", "claude-haiku-5-5", 0.02], ["extraction", "claude-haiku-5-5", 0.01]]);
    await chatWithLead(orgA, w.rows[0].id, { score: 20 }, [["chat", "gpt-5-mini", 0.01]]);
    await chatWithLead(orgB, null, { score: 99 }, [["chat", "claude-haiku-5-5", 5]]);
    const res = await (await signIn("owner@alpha.example")).get("/api/app/analytics?days=7");
    expect(res.body.websites).toEqual([expect.objectContaining({
      website: "Shop", conversations: 2, leads: 2, qualified: 1, won: 1, conversion_rate: 0.5, cost_usd: 0.04, cost_per_qualified_usd: 0.04,
    })]);
    expect(res.body.models).toEqual([
      expect.objectContaining({ model: "claude-haiku-5-5", conversations: 1, qualified: 1, cost_usd: 0.03, cost_per_qualified_usd: 0.03 }),
      expect.objectContaining({ model: "gpt-5-mini", conversations: 1, qualified: 0, cost_per_qualified_usd: null }),
    ]);
    expect(res.body.funnel).toEqual({ conversations: 2, engaged: 2, leads: 2, qualified: 1, contacted: 1, won: 1 });
    expect(res.body.daily).toHaveLength(7);
    expect(res.body.daily.at(-1)).toMatchObject({ conversations: 2, qualified: 1 });
  });
});

describe("A/B tests (8.7)", () => {
  it("starts a test, gives new chats a stable variant and its prompt, and reads the result", async () => {
    const owner = await signIn("owner@alpha.example");
    const made = await owner.post("/api/app/experiments").set(HEADER)
      .send({ name: "Contact first", variantA: "chat@v3", variantB: "chat@v3-contact-first", split: 0.5 });
    expect(made.status).toBe(201);
    expect((await owner.post("/api/app/experiments").set(HEADER).send({ name: "x", variantA: "chat@v3", variantB: "chat@v3-contact-first" })).status).toBe(409);

    const key = (await pool.query("insert into websites (org_id, name, site_key) values ($1, 'Shop', 'site_shop00000') returning site_key", [orgA])).rows[0].site_key;
    sent.length = 0;
    const first = await request(app()).post(`/api/public/${key}/chat`).send({ message: "Hi" });
    await request(app()).post(`/api/public/${key}/chat`).send({ message: "More", conversationId: first.body.conversationId });
    const conv = (await pool.query("select variant, experiment_id from conversations where id = $1", [first.body.conversationId])).rows[0];
    expect(conv.experiment_id).toBe(made.body.id);
    const version = conv.variant === "B" ? "chat@v3-contact-first" : "chat@v3";
    expect(sent.map((b) => b.prompt_version)).toEqual([version, version]);

    const list = await owner.get("/api/app/experiments");
    expect(list.body.experiments[0].result.verdict).toMatch(/Too early|No conversations/);
    expect((await owner.post(`/api/app/experiments/${made.body.id}/stop`).set(HEADER)).status).toBe(204);
  });

  it("is refused when the feature is off", async () => {
    const res = await (await signIn("bob@beta.example")).get("/api/app/experiments");
    expect(res.status).toBe(403);
  });
});
