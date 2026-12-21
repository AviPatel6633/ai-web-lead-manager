// The team's assistant on the API side (9.1, 9.3): its tools stay inside one
// organization, its drafts wait for approval, and only an approval sends.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { ResendSender } from "../../src/email/sender.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused", internalToken: "internal" };
const HEADER = { "x-requested-with": "lead-manager" };
const PASSWORD = "correct horse battery";
let hash: string;
let orgA: string;
let orgB: string;
let leadA: string;
let leadB: string;

beforeAll(async () => {
  db = await freshDatabase("agent");
  pool = db.pool;
  await runMigrations(pool);
  hash = await hashPassword(PASSWORD);
});
afterAll(async () => {
  await db.drop();
});

async function lead(orgId: string, name: string, email: string | null) {
  const c = await pool.query("insert into conversations (org_id) values ($1) returning id", [orgId]);
  await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'I need a shop', 4)", [c.rows[0].id]);
  const l = await pool.query("insert into leads (conversation_id, name, email, need, score) values ($1, $2, $3, 'shop', 80) returning id", [c.rows[0].id, name, email]);
  return l.rows[0].id as string;
}

beforeEach(async () => {
  await pool.query("truncate users, sessions, memberships, conversations, messages, leads, llm_calls, agent_runs, agent_actions, outbox restart identity cascade");
  await pool.query("delete from organizations where slug <> 'default'");
  orgA = (await pool.query(`insert into organizations (name, slug, features) values ('Alpha', 'alpha', '{"agent": true}') returning id`)).rows[0].id;
  orgB = (await pool.query("insert into organizations (name, slug) values ('Beta', 'beta') returning id")).rows[0].id;
  leadA = await lead(orgA, "Asha", "asha@candle.example");
  leadB = await lead(orgB, "Secret", "secret@beta.example");
  for (const [email, role] of [["mia@alpha.example", "member"], ["vee@alpha.example", "viewer"]]) {
    const u = await pool.query("insert into users (email, password_hash) values ($1, $2) returning id", [email, hash]);
    await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, $3)", [orgA, u.rows[0].id, role]);
  }
});

function internal(a: ReturnType<typeof createApp>, method: "get" | "post", path: string, orgId: string) {
  return request(a)[method](`/api/internal/agent${path}`).set("x-internal-token", "internal").set("x-org-id", orgId);
}

describe("the assistant's tools (9.1)", () => {
  it("search only one organization's leads, and need the internal token", async () => {
    const a = createApp({ config, db: pool, limiter: new MemoryLimiter() });
    const found = await internal(a, "post", "/leads/search", orgA).send({ min_score: 60 });
    expect(found.body.leads.map((l: any) => l.name)).toEqual(["Asha"]);
    expect((await internal(a, "post", "/leads/search", orgA).send({ query: "secret" })).body.leads).toEqual([]);
    expect((await request(a).post("/api/internal/agent/leads/search").set("x-org-id", orgA).send({})).status).toBe(401);
  });

  it("can't draft for another organization's lead or a lead without email", async () => {
    const a = createApp({ config, db: pool, limiter: new MemoryLimiter() });
    const body = { subject: "Your shop", body: "Hi, thanks for asking about a shop with us." };
    expect((await internal(a, "post", "/actions", orgA).send({ lead_id: leadB, ...body })).status).toBe(404);
    const noEmail = await lead(orgA, "Ravi", null);
    expect((await internal(a, "post", "/actions", orgA).send({ lead_id: noEmail, ...body })).body.detail).toBe("This lead has no email address");
    const ok = await internal(a, "post", "/actions", orgA).send({ lead_id: leadA, ...body });
    expect(ok.body).toMatchObject({ status: "pending", to: "asha@candle.example" });
  });
});

describe("runs and approvals (9.3)", () => {
  // A fake AI service: the run drafts one email through the real internal tool.
  function appWithAgent(sends: any[] = []) {
    let a: ReturnType<typeof createApp>;
    const fetchFn = (async (url: string, init: RequestInit) => {
      if (url.endsWith("/agent/run")) {
        const body = JSON.parse(String(init.body));
        await request(a).post("/api/internal/agent/actions").set("x-internal-token", "internal").set("x-org-id", body.org_id)
          .send({ run_id: body.run_id, lead_id: leadA, subject: "Your Candle Co shop", body: "Hi Asha, about your shop before Diwali." });
        return new Response(JSON.stringify({
          answer: "One draft is waiting for approval.", stopped: "done",
          steps: [{ step: 1, text: "", tool_calls: [{ name: "propose_email" }], results: [] }],
          usage: [{ task: "agent", model: "m", input_tokens: 500, output_tokens: 50, cost_usd: 0.004, latency_ms: 900 }],
        }), { status: 200 });
      }
      if (url === "https://api.resend.com/emails") {
        sends.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
      }
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    a = createApp({ config: { ...config, emailProvider: "resend", emailFrom: "team@alpha.example", resendApiKey: "re_key" }, db: pool, fetch: fetchFn, limiter: new MemoryLimiter() });
    return a;
  }

  async function signIn(a: ReturnType<typeof createApp>, email: string) {
    const agent = request.agent(a);
    expect((await agent.post("/api/auth/login").set(HEADER).send({ email, password: PASSWORD })).status).toBe(204);
    return agent;
  }

  it("runs the assistant, keeps its draft pending, and sends only on approval", async () => {
    const sends: any[] = [];
    const a = appWithAgent(sends);
    const mia = await signIn(a, "mia@alpha.example");
    const run = await mia.post("/api/app/agent/runs").set(HEADER).send({ request: "Draft follow-ups for hot leads" });
    expect(run.status).toBe(201);
    expect(run.body).toMatchObject({ status: "done", answer: "One draft is waiting for approval." });
    expect(run.body.actions).toEqual([expect.objectContaining({ status: "pending", lead_name: "Asha" })]);
    expect(sends).toEqual([]);
    const calls = await pool.query("select task, org_id from llm_calls");
    expect(calls.rows).toEqual([{ task: "agent", org_id: orgA }]);

    const actionId = run.body.actions[0].id;
    const viewer = await signIn(a, "vee@alpha.example");
    expect((await viewer.post(`/api/app/agent/actions/${actionId}/approve`).set(HEADER)).status).toBe(403);

    const approved = await mia.post(`/api/app/agent/actions/${actionId}/approve`).set(HEADER).send({ subject: "Your shop, before Diwali" });
    expect(approved.body).toMatchObject({ status: "sent", provider: "resend" });
    expect(sends).toEqual([{ from: "team@alpha.example", to: ["asha@candle.example"], subject: "Your shop, before Diwali", text: "Hi Asha, about your shop before Diwali.", reply_to: "mia@alpha.example" }]);
    expect((await pool.query("select to_address, provider_message_id from outbox")).rows).toEqual([{ to_address: "asha@candle.example", provider_message_id: "re_123" }]);
    // A second click doesn't send it again.
    expect((await mia.post(`/api/app/agent/actions/${actionId}/approve`).set(HEADER)).status).toBe(409);
    expect(sends).toHaveLength(1);
  });

  it("a rejected draft is never sent", async () => {
    const sends: any[] = [];
    const a = appWithAgent(sends);
    const mia = await signIn(a, "mia@alpha.example");
    const run = await mia.post("/api/app/agent/runs").set(HEADER).send({ request: "Draft follow-ups" });
    const id = run.body.actions[0].id;
    expect((await mia.post(`/api/app/agent/actions/${id}/reject`).set(HEADER)).status).toBe(204);
    expect((await mia.post(`/api/app/agent/actions/${id}/approve`).set(HEADER)).status).toBe(409);
    expect(sends).toEqual([]);
  });

  it("is refused when the feature is off", async () => {
    await pool.query("update organizations set features = '{}' where id = $1", [orgA]);
    const mia = await signIn(appWithAgent(), "mia@alpha.example");
    expect((await mia.post("/api/app/agent/runs").set(HEADER).send({ request: "x" })).status).toBe(403);
  });
});

describe("email sender", () => {
  it("reports a refused email as an error", async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ message: "domain not verified" }), { status: 403 })) as unknown as typeof fetch;
    await expect(new ResendSender("k", "a@b.co", fetchFn).send({ to: "x@y.co", subject: "s", body: "b" })).rejects.toThrow(/domain not verified/);
  });
});
