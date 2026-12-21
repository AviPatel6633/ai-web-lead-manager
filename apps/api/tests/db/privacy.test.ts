// 11.8 Data retention and the delete path: erasing a chat or a person removes
// every personal copy the product keeps, only inside the caller's business,
// keeps cost records, deletes attached files, and records the erasure.
import { mkdtemp, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { emailHash } from "../../src/privacy/erase.js";
import { sweepExpired } from "../../src/privacy/retention.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let dir: string;
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused", dataRetentionDays: 365,
};
const HEADER = { "x-requested-with": "lead-manager" };
const PASSWORD = "correct horse battery";
let hash: string;

beforeAll(async () => {
  db = await freshDatabase("privacy");
  pool = db.pool;
  await runMigrations(pool);
  hash = await hashPassword(PASSWORD);
  dir = await mkdtemp(join(tmpdir(), "privacy-"));
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query(
    `truncate users, sessions, memberships, websites, conversations, messages, llm_calls, leads, attachments,
       agent_runs, agent_actions, outbox, webhooks, webhook_deliveries, erasures, maintenance_runs restart identity cascade`,
  );
  await pool.query("delete from organizations where slug <> 'default'");
});

async function org(slug: string): Promise<string> {
  return (await pool.query("insert into organizations (name, slug) values ($1, $1) returning id", [slug])).rows[0].id;
}

async function admin(email: string, orgId: string, role = "admin") {
  const u = await pool.query("insert into users (email, name, password_hash) values ($1, 'A', $2) returning id", [email, hash]);
  await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, $3)", [orgId, u.rows[0].id, role]);
  const agent = request.agent(createApp({ config, db: pool, fetch: fetch, limiter: new MemoryLimiter() }));
  expect((await agent.post("/api/auth/login").set(HEADER).send({ email, password: PASSWORD })).status).toBe(204);
  return agent;
}

// A chat with everything that can hold personal data, in one organization.
async function chat(orgId: string, email: string, updatedAt = new Date()) {
  const site = (await pool.query("insert into websites (org_id, name, site_key) values ($1, 'S', $2) returning id", [orgId, `site_${Math.random().toString(16).slice(2, 14)}`])).rows[0].id;
  const c = (await pool.query("insert into conversations (website_id, updated_at) values ($1, $2) returning id", [site, updatedAt])).rows[0].id;
  await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', $2, 5), ($1, 'assistant', 'Thanks!', 2)", [c, `I'm Asha, ${email}`]);
  const lead = (await pool.query("insert into leads (conversation_id, name, email) values ($1, 'Asha', $2) returning id", [c, email])).rows[0].id;
  const file = join(dir, `${c}.png`);
  await writeFile(file, "png");
  await pool.query("insert into attachments (conversation_id, filename, media_type, storage_path) values ($1, 'a.png', 'image/png', $2)", [c, file]);
  await pool.query("insert into llm_calls (conversation_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms) values ($1, 'chat', 'm', 1, 1, 0.01, 1)", [c]);
  const run = (await pool.query("insert into agent_runs (org_id, request, steps) values ($1, 'follow up', $2) returning id", [orgId, JSON.stringify([{ result: { lead_id: lead } }])])).rows[0].id;
  const action = (await pool.query("insert into agent_actions (org_id, run_id, lead_id, kind, payload, status) values ($1, $2, $3, 'send_email', $4, 'sent') returning id", [orgId, run, lead, JSON.stringify({ to: email })])).rows[0].id;
  await pool.query("insert into outbox (org_id, action_id, to_address, subject, body, provider) values ($1, $2, $3, 'Hi', 'Body', 'log')", [orgId, action, email]);
  const hook = (await pool.query("insert into webhooks (org_id, url, secret) values ($1, 'https://x.example/h', 's') returning id", [orgId])).rows[0].id;
  await pool.query("insert into webhook_deliveries (org_id, webhook_id, event, payload) values ($1, $2, 'lead.created', $3)", [orgId, hook, JSON.stringify({ data: { conversation_id: c, email } })]);
  return { id: c, lead, file };
}

async function counts() {
  const r = await pool.query(`select
    (select count(*)::int from conversations) as conversations, (select count(*)::int from messages) as messages,
    (select count(*)::int from leads) as leads, (select count(*)::int from attachments) as attachments,
    (select count(*)::int from agent_runs) as runs, (select count(*)::int from agent_actions) as actions,
    (select count(*)::int from outbox) as outbox, (select count(*)::int from webhook_deliveries) as deliveries,
    (select count(*)::int from llm_calls) as calls`);
  return r.rows[0];
}

const exists = (f: string) => access(f).then(() => true, () => false);

describe("erasing one chat (11.8)", () => {
  it("removes every personal copy, keeps cost records, deletes files, records it", async () => {
    const a = await org("alpha");
    const agent = await admin("admin@alpha.example", a);
    const gone = await chat(a, "asha@cakes.example");
    const kept = await chat(a, "ravi@shop.example");
    const res = await agent.delete(`/api/app/conversations/${gone.id}`).set(HEADER);
    expect(res.body).toEqual({ conversations: 1, leads: 1 });
    expect(await counts()).toEqual({ conversations: 1, messages: 2, leads: 1, attachments: 1, runs: 1, actions: 1, outbox: 1, deliveries: 1, calls: 2 });
    expect((await pool.query("select count(*)::int as n from llm_calls where conversation_id is null")).rows[0].n).toBe(1);
    expect(await exists(gone.file)).toBe(false);
    expect(await exists(kept.file)).toBe(true);
    const log = await agent.get("/api/app/privacy");
    expect(log.body.erasures).toMatchObject([{ reason: "conversation", conversations: 1, leads: 1, files: 1 }]);
    expect(log.body.defaultRetentionDays).toBe(365);
  });

  it("can't reach another business's chat, and needs the admin role", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    const agent = await admin("admin@alpha.example", a);
    const theirs = await chat(b, "x@beta.example");
    expect((await agent.delete(`/api/app/conversations/${theirs.id}`).set(HEADER)).status).toBe(404);
    expect((await counts()).conversations).toBe(1);
    const member = await admin("member@alpha.example", a, "member");
    const mine = await chat(a, "y@alpha.example");
    expect((await member.delete(`/api/app/conversations/${mine.id}`).set(HEADER)).status).toBe(403);
  });
});

describe("erasing a person by email (11.8)", () => {
  it("previews, then erases their chats in this business only, keeping only a hash of the email", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    const agent = await admin("admin@alpha.example", a);
    await chat(a, "Asha@Cakes.example");
    await chat(a, "asha@cakes.example");
    await chat(a, "ravi@shop.example");
    await chat(b, "asha@cakes.example");
    const preview = await agent.post("/api/app/privacy/erase").set(HEADER).send({ email: "asha@cakes.example" });
    expect(preview.body).toEqual({ preview: true, conversations: 2, leads: 2 });
    expect((await counts()).conversations).toBe(4);
    const done = await agent.post("/api/app/privacy/erase").set(HEADER).send({ email: "asha@cakes.example", confirm: true });
    expect(done.body).toEqual({ preview: false, conversations: 2, leads: 2 });
    const left = await pool.query("select l.email, c.org_id from leads l join conversations c on c.id = l.conversation_id order by l.email");
    expect(left.rows.map((r) => r.email)).toEqual(["asha@cakes.example", "ravi@shop.example"]);
    expect(left.rows[0].org_id).toBe(b);
    const record = await pool.query("select email_sha256, reason from erasures");
    expect(record.rows).toEqual([{ email_sha256: emailHash("asha@cakes.example"), reason: "request" }]);
  });
});

describe("retention (11.8)", () => {
  it("erases chats past their business's retention period once a day", async () => {
    const a = await org("alpha");
    await pool.query(`update organizations set settings = '{"retentionDays": 30}' where id = $1`, [a]);
    const now = new Date("2026-12-21T03:00:00Z");
    const old = await chat(a, "old@x.example", new Date("2026-11-01T00:00:00Z"));
    await chat(a, "new@x.example", new Date("2026-12-10T00:00:00Z"));
    const b = await org("beta"); // default 365 days: a 50-day-old chat stays
    await chat(b, "b@x.example", new Date("2026-11-01T00:00:00Z"));
    expect(await sweepExpired(pool, config, now)).toBe(1);
    expect(await exists(old.file)).toBe(false);
    expect((await counts()).conversations).toBe(2);
    expect((await pool.query("select reason, conversations from erasures")).rows).toEqual([{ reason: "retention", conversations: 1 }]);
    await chat(a, "older@x.example", new Date("2026-10-01T00:00:00Z"));
    expect(await sweepExpired(pool, config, now)).toBe(0); // already ran today
    expect(await sweepExpired(pool, config, new Date("2026-12-22T03:00:00Z"))).toBe(1);
  });

  it("lets a business set 30 to 3650 days", async () => {
    const a = await org("alpha");
    const agent = await admin("owner@alpha.example", a, "owner");
    await agent.patch("/api/app/settings").set(HEADER).send({ settings: { retentionDays: 90 } });
    expect((await agent.get("/api/app/privacy")).body.retentionDays).toBe(90);
    await agent.patch("/api/app/settings").set(HEADER).send({ settings: { retentionDays: 5 } });
    expect((await agent.get("/api/app/privacy")).body.retentionDays).toBeNull();
  });
});

describe("deleting a business (11.8)", () => {
  it("removes the organization with all its data and files; needs the slug and a super-admin", async () => {
    const a = await org("alpha");
    const b = await org("beta");
    const one = await chat(a, "asha@cakes.example");
    await chat(b, "b@beta.example");
    const u = await pool.query("insert into users (email, name, password_hash, is_super_admin) values ('root@x.example', 'R', $1, true) returning id", [hash]);
    await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [b, u.rows[0].id]);
    const root = request.agent(createApp({ config, db: pool, fetch: fetch, limiter: new MemoryLimiter() }));
    expect((await root.post("/api/auth/login").set(HEADER).send({ email: "root@x.example", password: PASSWORD })).status).toBe(204);
    expect((await root.delete(`/api/admin/orgs/${a}`).set(HEADER).send({})).status).toBe(422);
    expect((await root.delete(`/api/admin/orgs/00000000-0000-4000-8000-000000000001`).set(HEADER).send({ confirm: "default" })).status).toBe(409);
    expect((await root.delete(`/api/admin/orgs/${a}`).set(HEADER).send({ confirm: "alpha" })).status).toBe(204);
    expect(await exists(one.file)).toBe(false);
    expect(await counts()).toEqual({ conversations: 1, messages: 2, leads: 1, attachments: 1, runs: 1, actions: 1, outbox: 1, deliveries: 1, calls: 1 });
    expect((await pool.query("select count(*)::int as n from organizations where id = $1", [a])).rows[0].n).toBe(0);
    const admin2 = await admin("admin@beta.example", b);
    expect((await admin2.delete(`/api/admin/orgs/${b}`).set(HEADER).send({ confirm: "beta" })).status).toBe(403);
  });
});
