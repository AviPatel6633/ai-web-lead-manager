// Webhooks (9.7): signed, checked against private addresses, sent by the
// worker with retries when a lead is created.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { runJob } from "../../src/jobs/handlers.js";
import { claim } from "../../src/jobs/queue.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { deliverWebhook, isPrivateAddress, signPayload, verifySignature, webhookUrlProblem } from "../../src/webhooks/deliver.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let orgId: string;
const config: Config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused" };
const HEADER = { "x-requested-with": "lead-manager" };
const publicDns = (async () => [{ address: "93.184.216.34", family: 4 }]) as any;

beforeAll(async () => {
  db = await freshDatabase("webhooks");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate users, sessions, memberships, conversations, messages, leads, llm_calls, webhooks, webhook_deliveries, jobs restart identity cascade");
  await pool.query("delete from organizations where slug <> 'default'");
  orgId = (await pool.query(`insert into organizations (name, slug, features) values ('Alpha', 'alpha', '{"webhooks": true}') returning id`)).rows[0].id;
});

describe("signatures", () => {
  it("signs and verifies, and rejects tampering and old timestamps", () => {
    const now = 1_766_300_000;
    const header = signPayload("whsec_x", '{"a":1}', now);
    expect(header).toMatch(/^t=1766300000,v1=[0-9a-f]{64}$/);
    expect(verifySignature("whsec_x", '{"a":1}', header, 300, now + 10)).toBe(true);
    expect(verifySignature("whsec_x", '{"a":2}', header, 300, now)).toBe(false);
    expect(verifySignature("other", '{"a":1}', header, 300, now)).toBe(false);
    expect(verifySignature("whsec_x", '{"a":1}', header, 300, now + 301)).toBe(false);
  });
});

describe("address checks (SSRF)", () => {
  it("knows private and special addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.5.4", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    expect(isPrivateAddress("172.32.0.1")).toBe(false);
  });

  it("accepts only public https addresses", async () => {
    expect(await webhookUrlProblem("http://hooks.example.com/x", publicDns)).toMatch(/https/);
    expect(await webhookUrlProblem("https://user:pw@hooks.example.com", publicDns)).toMatch(/password/);
    expect(await webhookUrlProblem("https://localhost/x", publicDns)).toMatch(/internet/);
    expect(await webhookUrlProblem("https://169.254.169.254/latest", publicDns)).toMatch(/internet/);
    const toPrivate = (async () => [{ address: "10.1.2.3", family: 4 }]) as any;
    expect(await webhookUrlProblem("https://sneaky.example.com", toPrivate)).toMatch(/internet/);
    expect(await webhookUrlProblem("https://hooks.example.com/leads", publicDns)).toBeNull();
  });
});

describe("delivery", () => {
  async function hookAndDelivery(url = "https://hooks.example.com/leads") {
    const hook = await pool.query("insert into webhooks (org_id, url, secret) values ($1, $2, 'whsec_test') returning id", [orgId, url]);
    const d = await pool.query(
      "insert into webhook_deliveries (org_id, webhook_id, event, payload) values ($1, $2, 'lead.created', $3) returning id",
      [orgId, hook.rows[0].id, JSON.stringify({ event: "lead.created", data: { id: "x" } })],
    );
    return d.rows[0].id as string;
  }

  it("posts a signed body and marks it delivered", async () => {
    const id = await hookAndDelivery();
    let seen: { url: string; init: RequestInit } | null = null;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response("ok", { status: 200 });
    }) as typeof fetch;
    await deliverWebhook(pool, fetchFn, id, { attempts: 1, max_attempts: 6 }, publicDns);
    const headers = seen!.init.headers as Record<string, string>;
    expect(verifySignature("whsec_test", String(seen!.init.body), headers["x-leadmanager-signature"]!)).toBe(true);
    expect(headers["x-leadmanager-event"]).toBe("lead.created");
    expect(seen!.init.redirect).toBe("manual");
    const row = (await pool.query("select status, attempts, response_status from webhook_deliveries where id = $1", [id])).rows[0];
    expect(row).toEqual({ status: "delivered", attempts: 1, response_status: 200 });
  });

  it("throws on an error answer so the job retries, and fails on the last try", async () => {
    const id = await hookAndDelivery();
    const fetchFn = (async () => new Response("no", { status: 500 })) as unknown as typeof fetch;
    await expect(deliverWebhook(pool, fetchFn, id, { attempts: 1, max_attempts: 2 }, publicDns)).rejects.toThrow(/HTTP 500/);
    expect((await pool.query("select status from webhook_deliveries where id = $1", [id])).rows[0].status).toBe("pending");
    await expect(deliverWebhook(pool, fetchFn, id, { attempts: 2, max_attempts: 2 }, publicDns)).rejects.toThrow();
    expect((await pool.query("select status, attempts from webhook_deliveries where id = $1", [id])).rows[0]).toEqual({ status: "failed", attempts: 2 });
  });

  it("never posts to an address that now points inside the network", async () => {
    const id = await hookAndDelivery();
    let called = false;
    const fetchFn = (async () => {
      called = true;
      return new Response("ok");
    }) as unknown as typeof fetch;
    const toPrivate = (async () => [{ address: "127.0.0.1", family: 4 }]) as any;
    await deliverWebhook(pool, fetchFn, id, { attempts: 1, max_attempts: 6 }, toPrivate);
    expect(called).toBe(false);
    expect((await pool.query("select status, last_error from webhook_deliveries where id = $1", [id])).rows[0].status).toBe("failed");
  });
});

describe("a new lead triggers lead.created", () => {
  it("queues one delivery per subscribed webhook when extraction creates the lead", async () => {
    await pool.query("insert into webhooks (org_id, url, secret) values ($1, 'https://hooks.example.com/a', 's1')", [orgId]);
    await pool.query("insert into webhooks (org_id, url, secret, active) values ($1, 'https://hooks.example.com/off', 's2', false)", [orgId]);
    const c = await pool.query("insert into conversations (org_id) values ($1) returning id", [orgId]);
    await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'I need a shop, asha@candle.example', 8)", [c.rows[0].id]);
    const lead = {
      name: "Asha", company: null, email: "asha@candle.example", phone: null, need: "shop", budget: null, timeline: null,
      intent: "high", confidence: 0.9, score: 70, score_reasons: [], summary: "Wants a shop", reasoning: "", source_quotes: {}, prompt_version: "extraction@v1",
    };
    const fetchFn = (async () => new Response(JSON.stringify({ lead, usage: [] }), { status: 200 })) as unknown as typeof fetch;
    const deps = { config, db: pool, fetch: fetchFn };
    await runJob(deps, { id: "1", kind: "extract_lead", payload: { conversationId: c.rows[0].id }, attempts: 1, max_attempts: 5 });
    const deliveries = await pool.query("select event, payload from webhook_deliveries");
    expect(deliveries.rows).toHaveLength(1);
    expect(deliveries.rows[0].payload).toMatchObject({ event: "lead.created", data: { name: "Asha", email: "asha@candle.example", score: 70 } });
    expect((await claim(pool))?.kind).toBe("deliver_webhook");
    // A second extraction updates the lead: no second event.
    await runJob(deps, { id: "2", kind: "extract_lead", payload: { conversationId: c.rows[0].id }, attempts: 1, max_attempts: 5 });
    expect((await pool.query("select count(*)::int as n from webhook_deliveries")).rows[0].n).toBe(1);
  });
});

describe("dashboard", () => {
  it("adds a webhook (secret shown once), lists it without the secret, and sends a test", async () => {
    const u = await pool.query("insert into users (email, password_hash) values ('ann@alpha.example', $1) returning id", [await hashPassword("correct horse battery")]);
    await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'admin')", [orgId, u.rows[0].id]);
    const app = createApp({ config, db: pool, limiter: new MemoryLimiter(), checkWebhookUrl: (url) => webhookUrlProblem(url, publicDns) });
    const agent = request.agent(app);
    await agent.post("/api/auth/login").set(HEADER).send({ email: "ann@alpha.example", password: "correct horse battery" });
    expect((await agent.post("/api/app/webhooks").set(HEADER).send({ url: "http://insecure.example.com" })).status).toBe(422);
    const made = await agent.post("/api/app/webhooks").set(HEADER).send({ url: "https://hooks.example.com/leads" });
    expect(made.status).toBe(201);
    expect(made.body.secret).toMatch(/^whsec_/);
    const list = await agent.get("/api/app/webhooks");
    expect(list.body.webhooks[0]).not.toHaveProperty("secret");
    const test = await agent.post(`/api/app/webhooks/${made.body.id}/test`).set(HEADER);
    expect(test.status).toBe(202);
    expect((await agent.get("/api/app/webhooks")).body.webhooks[0].deliveries).toHaveLength(1);
  });
});
