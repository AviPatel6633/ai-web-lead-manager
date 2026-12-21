// Phase 7: sign-in, organizations, tenant isolation with row-level security,
// roles, invites, business profile and monthly limits. Fake AI service, real PostgreSQL.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword, passwordProblem, verifyPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { withTenant } from "../../src/db/tenant.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused",
  adminToken: "admin", appUrl: "https://app.example",
};
const HEADER = { "x-requested-with": "lead-manager" };
const PASSWORD = "correct horse battery";
let hash: string;

beforeAll(async () => {
  db = await freshDatabase("tenancy");
  pool = db.pool;
  await runMigrations(pool);
  hash = await hashPassword(PASSWORD);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query(
    `truncate users, sessions, invites, memberships, websites, conversations, messages, llm_calls, leads,
       documents, chunks, safety_events restart identity cascade`,
  );
  await pool.query("delete from organizations where slug <> 'default'");
});

const sent: any[] = [];
const aiFetch = (async (_url: string, init: RequestInit) => {
  sent.push(JSON.parse(String(init.body)));
  return new Response(JSON.stringify({
    reply: "Hello!",
    usage: [{ task: "chat", model: "m", input_tokens: 10, output_tokens: 5, cost_usd: 0.5, latency_ms: 1 }],
  }), { status: 200 });
}) as typeof fetch;

function app() {
  return createApp({ config, db: pool, fetch: aiFetch, limiter: new MemoryLimiter() });
}

async function org(slug: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await pool.query(
    `insert into organizations (name, slug, settings, monthly_budget_usd, features) values ($1, $2, $3, $4, $5) returning id`,
    [slug.toUpperCase(), slug, JSON.stringify(extra.settings ?? {}), extra.budget ?? null, JSON.stringify(extra.features ?? {})],
  );
  return r.rows[0].id;
}

async function user(email: string, orgId: string | null, role = "owner", superAdmin = false): Promise<string> {
  const u = await pool.query("insert into users (email, name, password_hash, is_super_admin) values ($1, 'Test', $2, $3) returning id", [email, hash, superAdmin]);
  if (orgId) await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, $3)", [orgId, u.rows[0].id, role]);
  return u.rows[0].id;
}

// A signed-in supertest agent (it keeps the session cookie).
async function signIn(a: ReturnType<typeof app>, email: string) {
  const agent = request.agent(a);
  const res = await agent.post("/api/auth/login").set(HEADER).send({ email, password: PASSWORD });
  expect(res.status).toBe(204);
  return agent;
}

describe("passwords (7.1)", () => {
  it("hashes with scrypt and verifies", async () => {
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword("wrong password!", hash)).toBe(false);
    expect(await verifyPassword(PASSWORD, "garbage")).toBe(false);
  });

  it("refuses short and obvious passwords", () => {
    expect(passwordProblem("short")).toMatch(/at least 10/);
    expect(passwordProblem("aaaaaaaaaaaa")).toMatch(/easy/);
    expect(passwordProblem("asha2026longpass", "asha@candle.co")).toMatch(/email/);
    expect(passwordProblem(PASSWORD)).toBeNull();
  });
});

describe("sign-in (7.1)", () => {
  it("signs in with an HttpOnly cookie, shows who you are, and signs out", async () => {
    const a = app();
    const orgId = await org("bloom");
    await user("asha@bloom.example", orgId);
    const res = await request(a).post("/api/auth/login").set(HEADER).send({ email: "Asha@Bloom.example", password: PASSWORD });
    expect(res.status).toBe(204);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/lm_session=[\w-]{40,}; Path=\/api; HttpOnly; SameSite=Lax/);
    const stored = await pool.query("select id from sessions");
    expect(cookie).not.toContain(stored.rows[0].id); // only the hash is stored

    const agent = await signIn(a, "asha@bloom.example");
    const me = await agent.get("/api/auth/me");
    expect(me.body).toMatchObject({ user: { email: "asha@bloom.example" }, org: { id: orgId, slug: "bloom" }, role: "owner" });
    expect(me.body.org.features).toMatchObject({ knowledge: true, attachments: true, agent: false });
    expect((await agent.post("/api/auth/logout").set(HEADER)).status).toBe(204);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });

  it("gives the same answer for a wrong email and a wrong password, and slows down guessing", async () => {
    const a = app();
    await user("asha@bloom.example", null);
    const wrongPass = await request(a).post("/api/auth/login").set(HEADER).send({ email: "asha@bloom.example", password: "nope nope nope" });
    const wrongEmail = await request(a).post("/api/auth/login").set(HEADER).send({ email: "who@bloom.example", password: PASSWORD });
    expect(wrongPass.status).toBe(401);
    expect(wrongEmail.body).toEqual(wrongPass.body);
    for (let i = 0; i < 8; i++) await request(a).post("/api/auth/login").set(HEADER).send({ email: "x@y.co", password: "z" });
    expect((await request(a).post("/api/auth/login").set(HEADER).send({ email: "x@y.co", password: "z" })).status).toBe(429);
  });

  it("needs the CSRF header on anything that changes data", async () => {
    await user("asha@bloom.example", null);
    const res = await request(app()).post("/api/auth/login").send({ email: "asha@bloom.example", password: PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe("tenant isolation (7.3)", () => {
  it("row-level security hides other organizations' rows, even without a WHERE clause", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    await pool.query("insert into conversations (org_id) values ($1), ($1), ($2)", [a, b]);
    const conv = (await pool.query("select id from conversations where org_id = $1", [b])).rows[0].id;
    await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'secret of beta', 3)", [conv]);

    const seen = await withTenant(pool, a, async (c) => ({
      conversations: (await c.query("select org_id from conversations")).rows,
      messages: (await c.query("select * from messages")).rows,
      orgs: (await c.query("select slug from organizations")).rows,
    }));
    expect(seen.conversations).toEqual([{ org_id: a }, { org_id: a }]);
    expect(seen.messages).toEqual([]);
    expect(seen.orgs).toEqual([{ slug: "alpha" }]);
  });

  it("a tenant can't write into another organization's data", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    const conv = (await pool.query("insert into conversations (org_id) values ($1) returning id", [b])).rows[0].id;
    // The message's org comes from its conversation (a trigger), which tenant A can't see.
    await expect(withTenant(pool, a, (c) =>
      c.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'x', 1)", [conv]),
    )).rejects.toThrow();
    const updated = await withTenant(pool, a, (c) => c.query("update conversations set status = 'ended' where id = $1", [conv]));
    expect(updated.rowCount).toBe(0);
    await expect(withTenant(pool, a, (c) => c.query("update organizations set monthly_budget_usd = 999"))).rejects.toThrow(/permission denied/);
  });

  it("children take their organization from their parent", async () => {
    const a = await org("alpha");
    const w = await pool.query("insert into websites (org_id, name, site_key) values ($1, 'A', 'site_aaaaaaaaaaaa') returning id", [a]);
    const c = await pool.query("insert into conversations (website_id) values ($1) returning id, org_id", [w.rows[0].id]);
    expect(c.rows[0].org_id).toBe(a);
    const m = await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'hi', 1) returning org_id", [c.rows[0].id]);
    expect(m.rows[0].org_id).toBe(a);
  });

  it("the dashboard API only ever shows the signed-in organization", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    await user("ann@alpha.example", a);
    await pool.query("insert into websites (org_id, name, site_key) values ($1, 'Alpha site', 'site_alpha0000'), ($2, 'Beta site', 'site_beta00000')", [a, b]);
    const agent = await signIn(app(), "ann@alpha.example");
    const res = await agent.get("/api/app/websites");
    expect(res.body.websites.map((w: any) => w.name)).toEqual(["Alpha site"]);
    const betaSite = (await pool.query("select id from websites where org_id = $1", [b])).rows[0].id;
    expect((await agent.patch(`/api/app/websites/${betaSite}`).set(HEADER).send({ name: "hacked" })).status).toBe(404);
  });
});

describe("roles (7.7)", () => {
  it("a viewer can read but not change; an admin can't hand out owner", async () => {
    const a = await org("alpha");
    await user("vee@alpha.example", a, "viewer");
    await user("adam@alpha.example", a, "admin");
    const viewer = await signIn(app(), "vee@alpha.example");
    expect((await viewer.get("/api/app/settings")).status).toBe(200);
    expect((await viewer.post("/api/app/websites").set(HEADER).send({ name: "x" })).status).toBe(403);
    const admin = await signIn(app(), "adam@alpha.example");
    expect((await admin.post("/api/app/team/invites").set(HEADER).send({ email: "o@alpha.example", role: "owner" })).status).toBe(403);
    const invite = await admin.post("/api/app/team/invites").set(HEADER).send({ email: "m@alpha.example", role: "member" });
    expect(invite.status).toBe(201);
    expect(invite.body.link).toMatch(/^https:\/\/app\.example\/invite\/[\w-]{40,}$/);
  });

  it("keeps at least one owner", async () => {
    const a = await org("alpha");
    const owner = await user("olga@alpha.example", a, "owner");
    const agent = await signIn(app(), "olga@alpha.example");
    expect((await agent.patch(`/api/app/team/${owner}`).set(HEADER).send({ role: "admin" })).status).toBe(409);
  });
});

describe("onboarding and invites (7.8)", () => {
  it("a super-admin creates an organization; its owner accepts the invite and signs in", async () => {
    const a = app();
    await user("root@product.example", null, "owner", true);
    const sa = await signIn(a, "root@product.example");
    const made = await sa.post("/api/admin/orgs").set(HEADER)
      .send({ name: "Candle Co", slug: "candle-co", ownerEmail: "asha@candle.example", monthlyBudgetUsd: 25, features: { agent: true, bogus: true } });
    expect(made.status).toBe(201);
    const token = made.body.invite.link.split("/invite/")[1];

    const info = await request(a).get(`/api/auth/invites/${token}`);
    expect(info.body).toEqual({ email: "asha@candle.example", orgName: "Candle Co", role: "owner", hasAccount: false });
    expect((await request(a).post(`/api/auth/invites/${token}/accept`).set(HEADER).send({ password: "short" })).status).toBe(422);
    const owner = request.agent(a);
    expect((await owner.post(`/api/auth/invites/${token}/accept`).set(HEADER).send({ password: PASSWORD, name: "Asha" })).status).toBe(201);
    const me = await owner.get("/api/auth/me");
    expect(me.body).toMatchObject({ user: { email: "asha@candle.example", name: "Asha" }, org: { slug: "candle-co" }, role: "owner" });
    expect(me.body.org.features).toMatchObject({ agent: true });
    // The link works once.
    expect((await request(a).get(`/api/auth/invites/${token}`)).status).toBe(404);

    const list = await sa.get("/api/admin/orgs");
    expect(list.body.organizations.map((o: any) => o.slug)).toEqual(["default", "candle-co"]);
    expect((await owner.get("/api/admin/orgs")).status).toBe(403);
  });

  it("a super-admin sets limits and switches features", async () => {
    const a = app();
    const orgId = await org("alpha");
    await user("root@product.example", null, "owner", true);
    const sa = await signIn(a, "root@product.example");
    const res = await sa.patch(`/api/admin/orgs/${orgId}`).set(HEADER).send({ monthlyBudgetUsd: 10, features: { attachments: false } });
    expect(res.body).toMatchObject({ monthly_budget_usd: "10.00", features: { attachments: false, knowledge: true } });
    const cleared = await sa.patch(`/api/admin/orgs/${orgId}`).set(HEADER).send({ monthlyBudgetUsd: null });
    expect(cleared.body.monthly_budget_usd).toBeNull();
  });
});

describe("business profile and limits (7.5, 7.6)", () => {
  async function site(orgId: string, settings: object = {}) {
    const r = await pool.query("insert into websites (org_id, name, site_key, settings) values ($1, 'Bloom Dental', 'site_bloom0000', $2) returning site_key", [orgId, JSON.stringify(settings)]);
    return r.rows[0].site_key as string;
  }

  it("sends the organization's profile with each turn, with website overrides", async () => {
    const orgId = await org("bloom", { settings: { about: "Family dentist", tone: "formal", products: "Cleaning: Rs 1,500" } });
    const key = await site(orgId, { tone: "warm", assistantName: "Maya" });
    sent.length = 0;
    const res = await request(app()).post(`/api/public/${key}/chat`).send({ message: "Hi" });
    expect(res.status).toBe(200);
    expect(sent[0].business).toEqual({
      name: "Bloom Dental", assistant_name: "Maya", about: "Family dentist", tone: "warm",
      questions: [], products: "Cleaning: Rs 1,500", avoid: "",
    });
  });

  it("pauses the chat when the monthly budget is used up", async () => {
    const orgId = await org("bloom", { budget: 1, settings: { fallbackContact: "Call 020 1234" } });
    const key = await site(orgId);
    const a = app();
    const first = await request(a).post(`/api/public/${key}/chat`).send({ message: "Hi" });
    const second = await request(a).post(`/api/public/${key}/chat`).send({ message: "Again", conversationId: first.body.conversationId });
    expect(second.status).toBe(200); // 0.5 USD spent so far, under 1
    const third = await request(a).post(`/api/public/${key}/chat`).send({ message: "Third", conversationId: first.body.conversationId });
    expect(third.status).toBe(403);
    expect(third.body).toMatchObject({ code: "budget", fallbackContact: "Call 020 1234" });
  });

  it("a switched-off feature is refused", async () => {
    const orgId = await org("bloom", { features: { attachments: false } });
    const key = await site(orgId);
    const res = await request(app()).post(`/api/public/${key}/attachments`).send({ filename: "a.png", media_type: "image/png", content_base64: "iVBORw0KGgoAAAAAAAAAAA==" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("feature_off");
  });

  it("the owner edits the business profile, but not the limits", async () => {
    const orgId = await org("bloom");
    await user("olga@bloom.example", orgId);
    const agent = await signIn(app(), "olga@bloom.example");
    const res = await agent.patch("/api/app/settings").set(HEADER)
      .send({ settings: { about: "Dentist in Pune", questions: ["Child or adult?"], secret: "x" }, monthly_budget_usd: 1 });
    expect(res.body.settings).toEqual({ about: "Dentist in Pune", questions: ["Child or adult?"] });
    expect((await pool.query("select monthly_budget_usd from organizations where id = $1", [orgId])).rows[0].monthly_budget_usd).toBeNull();
  });
});

describe("prompt cache counts (10.1)", () => {
  it("saves cache tokens and shows how much of the prompt came from the cache", async () => {
    const { insertCalls } = await import("../../src/chat/repository.js");
    const orgId = await org("cachey");
    await user("cache@cachey.example", orgId);
    await insertCalls(pool, null, null, [
      { task: "chat", model: "m", input_tokens: 100, output_tokens: 5, cost_usd: 0.01, latency_ms: 1, cache_write_tokens: 100, cache_read_tokens: 300 },
      { task: "extraction", model: "m", input_tokens: 50, output_tokens: 5, cost_usd: 0.01, latency_ms: 1 },
    ], orgId);
    const saved = await pool.query("select task, cache_write_tokens, cache_read_tokens from llm_calls order by task");
    expect(saved.rows).toEqual([
      { task: "chat", cache_write_tokens: 100, cache_read_tokens: 300 },
      { task: "extraction", cache_write_tokens: 0, cache_read_tokens: 0 },
    ]);
    const agent = await signIn(app(), "cache@cachey.example");
    const usage = await agent.get("/api/app/usage");
    const chat = usage.body.byTask.find((t: { task: string }) => t.task === "chat");
    expect(chat.cached_share).toBeCloseTo(0.6);
    expect(usage.body.byTask.find((t: { task: string }) => t.task === "extraction").cached_share).toBe(0);
  });
});

describe("changing a password (11.7)", () => {
  it("needs the current password, checks the new one, and signs out other sessions", async () => {
    const orgId = await org("pw");
    await user("pw@pw.example", orgId);
    const a = app();
    const first = await signIn(a, "pw@pw.example");
    const second = await signIn(a, "pw@pw.example");
    expect((await first.post("/api/auth/password").set(HEADER).send({ current: "wrong one!!", next: "a new long password" })).status).toBe(403);
    expect((await first.post("/api/auth/password").set(HEADER).send({ current: PASSWORD, next: "short" })).status).toBe(422);
    expect((await first.post("/api/auth/password").set(HEADER).send({ current: PASSWORD, next: "a new long password" })).status).toBe(204);
    expect((await first.get("/api/auth/me")).status).toBe(200);
    expect((await second.get("/api/auth/me")).status).toBe(401);
    expect((await request(a).post("/api/auth/login").set(HEADER).send({ email: "pw@pw.example", password: PASSWORD })).status).toBe(401);
    expect((await request(a).post("/api/auth/login").set(HEADER).send({ email: "pw@pw.example", password: "a new long password" })).status).toBe(204);
  });
});
