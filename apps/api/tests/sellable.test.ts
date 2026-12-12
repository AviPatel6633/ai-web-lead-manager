// The sellable v1 features against a real PostgreSQL: the widget API, the lead
// worker and alerts, the spend cap, rate limits and the admin API.
// The AI service is a fake fetch, so no network or API key is needed.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leadsCsv } from "../src/admin/routes.js";
import type { Alerter, AlertResult } from "../src/alerts/send.js";
import { alertText } from "../src/alerts/send.js";
import { createApp } from "../src/app.js";
import { createClient, type ClientInput } from "../src/clients/repository.js";
import { DEFAULT_SETTINGS } from "../src/clients/settings.js";
import type { Config } from "../src/config.js";
import { runMigrations } from "../src/db/migrations.js";
import type { Pool } from "../src/db/pool.js";
import type { Lead } from "../src/leads/repository.js";
import { SEED_CLIENTS } from "../src/seed.js";
import { freshDatabase, type TestDatabase } from "./db/helpers.js";

const TOKEN = "test-admin-token-1234567890";
const baseConfig: Config = {
  port: 0,
  aiServiceUrl: "http://ai.test",
  aiServiceTimeoutMs: 1_000,
  databaseUrl: "postgres://unused@localhost/unused",
  adminToken: TOKEN,
  rateLimitPerIp: { max: 100, windowMs: 60_000 },
  rateLimitPerSite: { max: 1000, windowMs: 60_000 },
};

let db: TestDatabase;
let pool: Pool;

beforeAll(async () => {
  db = await freshDatabase("sellable");
  pool = db.pool;
  await runMigrations(pool);
});

afterAll(async () => {
  await db.drop();
});

beforeEach(async () => {
  await pool.query("truncate clients, conversations, messages, llm_calls, leads, alerts restart identity cascade");
});

function client(overrides: Partial<ClientInput> = {}): ClientInput {
  return {
    siteKey: "acme-web",
    name: "Acme Plumbing",
    isDemo: false,
    active: true,
    settings: { ...DEFAULT_SETTINGS, assistantName: "Pip", faq: "Call-out fee: $80." },
    allowedOrigins: ["https://acme.example"],
    alertEmails: ["owner@acme.example"],
    sheetWebhookUrl: "https://script.google.com/macros/s/test/exec",
    monthlyBudgetUsd: 10,
    ...overrides,
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const usage = (task: string, cost = 0.0001) => ({
  task, model: "claude-haiku-5-5", input_tokens: 100, output_tokens: 20, cost_usd: cost, latency_ms: 500,
});

const LEAD = {
  name: "Jo", email: "jo@home.example", phone: null, company: null, need: "Fix a leaking pipe",
  budget: null, timeline: "this week", location: "Leeds", intent: "hot", summary: "Jo needs a pipe fixed this week.",
  score: 75,
};

// A fake AI service: /chat replies, /extract returns LEAD.
function fakeAi(opts: { chatCost?: number } = {}) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === "http://ai.test/chat") return json(200, { reply: "Happy to help!", usage: [usage("chat", opts.chatCost)] });
    if (url === "http://ai.test/extract") return json(200, { lead: LEAD, usage: [usage("extraction")] });
    throw new Error(`unexpected fetch ${url}`);
  });
}

class FakeAlerter implements Alerter {
  sent: { client: string | null; lead: Lead }[] = [];
  async send(c: { name: string } | null, lead: Lead): Promise<AlertResult[]> {
    this.sent.push({ client: c?.name ?? null, lead });
    return [{ channel: "email", status: "sent", detail: "to owner@acme.example" }];
  }
}

function makeApp(fetchFn = fakeAi(), config: Partial<Config> = {}, alerter = new FakeAlerter()) {
  const app = createApp({ config: { ...baseConfig, ...config }, db: pool, fetch: fetchFn as unknown as typeof fetch, alerter });
  return { app, fetchFn, alerter };
}

function aiBody(fetchFn: ReturnType<typeof vi.fn>, url: string) {
  const call = fetchFn.mock.calls.find((c) => c[0] === url)!;
  return JSON.parse((call[1] as RequestInit).body as string);
}

describe("widget API", () => {
  it("returns the public config without private settings", async () => {
    await createClient(pool, client());
    const { app } = makeApp();
    const res = await request(app).get("/api/widget/acme-web/config");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Acme Plumbing", assistantName: "Pip", active: true });
    expect(res.body.faq).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain("Call-out fee");
  });

  it("answers 404 for an unknown site key", async () => {
    const { app } = makeApp();
    expect((await request(app).get("/api/widget/nope-nope/config")).status).toBe(404);
  });

  it("allows the client's own website and blocks others (CORS)", async () => {
    await createClient(pool, client());
    const { app } = makeApp();
    const ok = await request(app).options("/api/widget/acme-web/chat").set("origin", "https://acme.example");
    expect(ok.status).toBe(204);
    expect(ok.headers["access-control-allow-origin"]).toBe("https://acme.example");
    const bad = await request(app).get("/api/widget/acme-web/config").set("origin", "https://evil.example");
    expect(bad.status).toBe(403);
  });

  it("chats with the client's profile and saves the conversation under the client", async () => {
    const c = await createClient(pool, client());
    const { app, fetchFn } = makeApp();
    const res = await request(app)
      .post("/api/widget/acme-web/chat")
      .set("origin", "https://acme.example")
      .send({ message: "My pipe is leaking", pageUrl: "https://acme.example/contact" });
    expect(res.status).toBe(200);
    expect(res.body.reply).toBe("Happy to help!");
    expect(aiBody(fetchFn, "http://ai.test/chat").client).toMatchObject({
      business_name: "Acme Plumbing", assistant_name: "Pip", faq: "Call-out fee: $80.",
    });
    const conv = await pool.query("select client_id, page_url from conversations");
    expect(conv.rows).toEqual([{ client_id: c.id, page_url: "https://acme.example/contact" }]);
  });

  it("never opens another client's conversation", async () => {
    await createClient(pool, client());
    await createClient(pool, client({ siteKey: "other-site", name: "Other", allowedOrigins: [] }));
    const { app } = makeApp();
    const first = await request(app).post("/api/widget/acme-web/chat").send({ message: "hi" });
    const id = first.body.conversationId;
    expect((await request(app).get(`/api/widget/other-site/conversations/${id}/messages`)).status).toBe(404);
    expect((await request(app).post("/api/widget/other-site/chat").send({ conversationId: id, message: "x" })).status)
      .toBe(404);
    // ...and the dev chat page can't read widget chats either.
    expect((await request(app).get(`/api/conversations/${id}/messages`)).status).toBe(404);
    const own = await request(app).get(`/api/widget/acme-web/conversations/${id}/messages`);
    expect(own.body.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
  });

  it("rate-limits one visitor", async () => {
    await createClient(pool, client());
    const { app } = makeApp(fakeAi(), { rateLimitPerIp: { max: 2, windowMs: 60_000 } });
    for (let i = 0; i < 2; i++) {
      expect((await request(app).post("/api/widget/acme-web/chat").send({ message: `m${i}` })).status).toBe(200);
    }
    const res = await request(app).post("/api/widget/acme-web/chat").send({ message: "again" });
    expect(res.status).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("pauses the chat once the monthly budget is spent, without calling the AI", async () => {
    await createClient(pool, client({ monthlyBudgetUsd: 0.5, settings: { ...DEFAULT_SETTINGS, fallbackContact: "Call 123" } }));
    const fetchFn = fakeAi({ chatCost: 0.6 });
    const { app } = makeApp(fetchFn);
    expect((await request(app).post("/api/widget/acme-web/chat").send({ message: "one" })).status).toBe(200);
    const calls = fetchFn.mock.calls.length;
    const res = await request(app).post("/api/widget/acme-web/chat").send({ message: "two" });
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: "budget", fallbackContact: "Call 123" });
    expect(fetchFn.mock.calls.length).toBe(calls);
  });

  it("is offline for an inactive client", async () => {
    await createClient(pool, client({ active: false }));
    const { app } = makeApp();
    const res = await request(app).post("/api/widget/acme-web/chat").send({ message: "hi" });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("offline");
  });
});

describe("lead worker", () => {
  it("skips the first message without contact details, then extracts and alerts once", async () => {
    await createClient(pool, client());
    const { app, fetchFn, alerter } = makeApp();
    const first = await request(app).post("/api/widget/acme-web/chat").send({ message: "My pipe is leaking" });
    await app.leads.idle();
    expect(fetchFn.mock.calls.some((c) => c[0] === "http://ai.test/extract")).toBe(false);

    const id = first.body.conversationId;
    await request(app).post("/api/widget/acme-web/chat").send({ conversationId: id, message: "I'm Jo, jo@home.example" });
    await app.leads.idle();

    const lead = await pool.query("select name, email, score, intent, alerted_at from leads");
    expect(lead.rows[0]).toMatchObject({ name: "Jo", email: "jo@home.example", score: 75, intent: "hot" });
    expect(lead.rows[0].alerted_at).not.toBeNull();
    const extraction = await pool.query("select count(*)::int as n from llm_calls where task = 'extraction'");
    expect(extraction.rows[0].n).toBe(1);
    expect(alerter.sent).toHaveLength(1);
    expect(alerter.sent[0]!.client).toBe("Acme Plumbing");
    const alerts = await pool.query("select channel, status from alerts");
    expect(alerts.rows).toEqual([{ channel: "email", status: "sent" }]);

    // A third message updates the lead but doesn't alert again.
    await request(app).post("/api/widget/acme-web/chat").send({ conversationId: id, message: "Thanks!" });
    await app.leads.idle();
    expect(alerter.sent).toHaveLength(1);
    expect((await pool.query("select count(*)::int as n from leads")).rows[0].n).toBe(1);
  });

  it("extracts straight away when the first message has an email", async () => {
    await createClient(pool, client());
    const { app, alerter } = makeApp();
    await request(app).post("/api/widget/acme-web/chat").send({ message: "Call me back: jo@home.example" });
    await app.leads.idle();
    expect(alerter.sent).toHaveLength(1);
  });

  it("keeps the chat working when extraction fails", async () => {
    await createClient(pool, client());
    const fetchFn = vi.fn(async (url: string) =>
      url.endsWith("/chat") ? json(200, { reply: "ok", usage: [usage("chat")] }) : json(502, { detail: "LLM request failed" }),
    );
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { app } = makeApp(fetchFn);
    const res = await request(app).post("/api/widget/acme-web/chat").send({ message: "jo@home.example" });
    await app.leads.idle();
    expect(res.status).toBe(200);
    expect((await pool.query("select count(*)::int as n from leads")).rows[0].n).toBe(0);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it("writes a readable alert email", () => {
    const { subject, text } = alertText(
      { name: "Acme Plumbing" } as never,
      { ...LEAD, id: "1", conversationId: "c1", clientId: null, status: "new", alertedAt: null,
        createdAt: "", updatedAt: "", pageUrl: "https://acme.example" } as Lead,
      "https://agent.example",
    );
    expect(subject).toBe("New hot lead from your website chat: Jo");
    expect(text).toContain("Email: jo@home.example");
    expect(text).toContain("https://agent.example/admin#/conversations/c1");
  });
});

describe("admin API", () => {
  const auth = { authorization: `Bearer ${TOKEN}` };

  it("is off without ADMIN_TOKEN and refuses a wrong token", async () => {
    expect((await request(makeApp(fakeAi(), { adminToken: undefined }).app).get("/api/admin/clients")).status).toBe(503);
    const { app } = makeApp();
    expect((await request(app).get("/api/admin/clients")).status).toBe(401);
    expect((await request(app).get("/api/admin/clients").set("authorization", "Bearer wrong")).status).toBe(401);
  });

  it("creates, lists and updates clients, and checks the input", async () => {
    const { app } = makeApp();
    const bad = await request(app).post("/api/admin/clients").set(auth).send({ name: "X", alertEmails: "nope" });
    expect(bad.status).toBe(422);

    const created = await request(app).post("/api/admin/clients").set(auth).send({
      name: "Bright Dental",
      alertEmails: "a@b.example, c@d.example",
      allowedOrigins: ["https://bright.example/some/page"],
      settings: { greeting: "Hello!", primaryColor: "#112233" },
    });
    expect(created.status).toBe(201);
    expect(created.body.client.siteKey).toMatch(/^bright-dental-[0-9a-f]{6}$/);
    expect(created.body.client.allowedOrigins).toEqual(["https://bright.example"]);
    expect(created.body.client.settings.greeting).toBe("Hello!");

    const id = created.body.client.id;
    const updated = await request(app).put(`/api/admin/clients/${id}`).set(auth).send({ settings: { faq: "Open 9-5" } });
    expect(updated.status).toBe(200);
    expect(updated.body.client.settings).toMatchObject({ greeting: "Hello!", faq: "Open 9-5" });

    const list = await request(app).get("/api/admin/clients").set(auth);
    expect(list.body.clients).toHaveLength(1);
    expect(list.body.clients[0]).toMatchObject({ name: "Bright Dental", monthSpendUsd: 0, leadCount: 0 });
  });

  it("shows leads, conversations and costs, exports CSV and deletes a chat", async () => {
    const c = await createClient(pool, client());
    const { app } = makeApp();
    const chat = await request(app).post("/api/widget/acme-web/chat").send({ message: "jo@home.example leak!" });
    await app.leads.idle();

    const leads = await request(app).get(`/api/admin/clients/${c.id}/leads`).set(auth);
    expect(leads.body.leads[0]).toMatchObject({ name: "Jo", status: "new" });

    const patched = await request(app).patch(`/api/admin/leads/${leads.body.leads[0].id}`).set(auth).send({ status: "won" });
    expect(patched.body.lead.status).toBe("won");
    expect((await request(app).patch(`/api/admin/leads/1`).set(auth).send({ status: "maybe" })).status).toBe(422);

    const csv = await request(app).get(`/api/admin/clients/${c.id}/leads?format=csv`).set(auth);
    expect(csv.headers["content-type"]).toContain("text/csv");
    expect(csv.text).toContain('"jo@home.example"');

    const convs = await request(app).get(`/api/admin/clients/${c.id}/conversations`).set(auth);
    expect(convs.body.conversations[0]).toMatchObject({ messageCount: 2, leadName: "Jo" });

    const view = await request(app).get(`/api/admin/conversations/${chat.body.conversationId}`).set(auth);
    expect(view.body.messages).toHaveLength(2);
    expect(view.body.calls.map((x: { task: string }) => x.task)).toEqual(["chat", "extraction"]);
    expect(view.body.alerts).toHaveLength(1);

    expect((await request(app).delete(`/api/admin/conversations/${chat.body.conversationId}`).set(auth)).status).toBe(204);
    expect((await pool.query("select count(*)::int as n from leads")).rows[0].n).toBe(0);
  });

  it("CSV export defuses spreadsheet formulas", () => {
    const csv = leadsCsv([{ name: "=HYPERLINK(\"x\")" } as unknown as Lead]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("seed data", () => {
  it("has three labelled demo clients and a starter client, all valid", async () => {
    expect(SEED_CLIENTS.filter((c) => c.isDemo).map((c) => c.siteKey)).toEqual(["demo-law", "demo-visa", "demo-dental"]);
    for (const c of SEED_CLIENTS) await createClient(pool, c);
    for (const c of SEED_CLIENTS.filter((x) => x.isDemo)) {
      expect(c.name).toContain("(demo)");
      expect(c.settings.description).toContain("not a real company");
    }
  });
});

describe("dev chat page in production", () => {
  it("is switched off with DEV_CHAT=false", async () => {
    const { app } = makeApp(fakeAi(), { devChat: false });
    expect((await request(app).post("/api/chat").send({ message: "hi" })).status).toBe(404);
  });
});
