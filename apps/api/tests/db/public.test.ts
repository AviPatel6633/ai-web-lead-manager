// The widget's public API (Phase 6): websites and site keys, CORS per website,
// rate limits, and conversations scoped to their website.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused",
  adminToken: "admin", rateLimitPerIp: 3, rateLimitPerSite: 100,
};

beforeAll(async () => {
  db = await freshDatabase("public");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate websites, conversations, messages, llm_calls, safety_events, jobs restart identity cascade");
});

const aiFetch = vi.fn(async () =>
  new Response(JSON.stringify({ reply: "Hello!", usage: [{ task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0, latency_ms: 1 }] }), { status: 200 }),
) as unknown as typeof fetch;

function app(overrides: Partial<Config> = {}) {
  return createApp({ config: { ...config, ...overrides }, db: pool, fetch: aiFetch, limiter: new MemoryLimiter() });
}

async function newWebsite(a: ReturnType<typeof createApp>, body: object = {}) {
  const res = await request(a).post("/api/websites").set("authorization", "Bearer admin")
    .send({ name: "Bloom Dental", allowedOrigins: ["https://bloomdental.in"], settings: { assistantName: "Maya", primaryColor: "#123456", bogus: 1 }, ...body });
  expect(res.status).toBe(201);
  return res.body as { id: string; site_key: string; settings: Record<string, unknown> };
}

describe("websites (6.2)", () => {
  it("creates a website with a random public site key and clean settings", async () => {
    const w = await newWebsite(app());
    expect(w.site_key).toMatch(/^site_[0-9a-f]{24}$/);
    expect(w.settings).toEqual({ assistantName: "Maya", primaryColor: "#123456" });
  });

  it("needs the admin token and valid origins", async () => {
    expect((await request(app()).post("/api/websites").send({ name: "x" })).status).toBe(401);
    const bad = await request(app()).post("/api/websites").set("authorization", "Bearer admin").send({ name: "x", allowedOrigins: ["ftp://a"] });
    expect(bad.status).toBe(422);
  });
});

describe("public widget API (6.3, 6.4)", () => {
  it("serves the widget settings by site key", async () => {
    const a = app();
    const w = await newWebsite(a);
    const res = await request(a).get(`/api/public/${w.site_key}/config`).set("origin", "https://bloomdental.in");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Bloom Dental", assistantName: "Maya", primaryColor: "#123456", active: true });
    expect(res.headers["access-control-allow-origin"]).toBe("https://bloomdental.in");
    expect((await request(a).get("/api/public/site_doesnotexist000/config")).status).toBe(404);
  });

  it("refuses origins the website didn't allow, and answers preflights", async () => {
    const a = app();
    const w = await newWebsite(a);
    const evil = await request(a).post(`/api/public/${w.site_key}/chat`).set("origin", "https://evil.example").send({ message: "Hi" });
    expect(evil.status).toBe(403);
    const pre = await request(a).options(`/api/public/${w.site_key}/chat/stream`).set("origin", "https://bloomdental.in");
    expect(pre.status).toBe(204);
    expect(pre.headers["access-control-allow-methods"]).toContain("POST");
  });

  it("chats through the site key and keeps the conversation with its website", async () => {
    const a = app();
    const w = await newWebsite(a);
    const other = await newWebsite(a, { name: "Other", allowedOrigins: [] });
    const res = await request(a).post(`/api/public/${w.site_key}/chat`).set("origin", "https://bloomdental.in")
      .send({ message: "Hi", pageUrl: "https://bloomdental.in/braces" });
    expect(res.status).toBe(200);
    const id = res.body.conversationId;
    const conv = await pool.query("select website_id, page_url from conversations");
    expect(conv.rows).toEqual([{ website_id: w.id, page_url: "https://bloomdental.in/braces" }]);
    // the same id through another site key, or through the internal page, is not found
    expect((await request(a).get(`/api/public/${other.site_key}/conversations/${id}/messages`)).status).toBe(404);
    expect((await request(a).get(`/api/conversations/${id}/messages`)).status).toBe(404);
    expect((await request(a).get(`/api/public/${w.site_key}/conversations/${id}/messages`)).status).toBe(200);
  });

  it("an inactive website answers offline with its fallback contact", async () => {
    const a = app();
    const w = await newWebsite(a, { settings: { fallbackContact: "Call 020 4000 1234" } });
    await request(a).patch(`/api/websites/${w.id}`).set("authorization", "Bearer admin").send({ active: false });
    const res = await request(a).post(`/api/public/${w.site_key}/chat`).send({ message: "Hi" });
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ code: "offline", fallbackContact: "Call 020 4000 1234" });
  });

  it("ends a chat for extraction through the site key", async () => {
    const a = app();
    const w = await newWebsite(a);
    const chat = await request(a).post(`/api/public/${w.site_key}/chat`).send({ message: "Hi" });
    const res = await request(a).post(`/api/public/${w.site_key}/conversations/${chat.body.conversationId}/end`);
    expect(res.status).toBe(202);
    expect((await pool.query("select kind from jobs")).rows).toEqual([{ kind: "extract_lead" }]);
  });
});

describe("rate limits (6.5)", () => {
  it("limits messages per visitor IP and records it", async () => {
    const a = app();
    const w = await newWebsite(a, { allowedOrigins: [] });
    for (let i = 0; i < 3; i++) {
      expect((await request(a).post(`/api/public/${w.site_key}/chat`).send({ message: `Hi ${i}` })).status).toBe(200);
    }
    const blocked = await request(a).post(`/api/public/${w.site_key}/chat`).send({ message: "again" });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 20));
    expect((await pool.query("select kind from safety_events")).rows).toEqual([{ kind: "rate_limited" }]);
  });

  it("the memory limiter resets after the window", async () => {
    let now = 0;
    const l = new MemoryLimiter(() => now);
    expect((await l.hit("k", 1, 60)).allowed).toBe(true);
    expect((await l.hit("k", 1, 60)).allowed).toBe(false);
    now += 60_001;
    expect((await l.hit("k", 1, 60)).allowed).toBe(true);
  });
});

describe("internal chat page switch", () => {
  it("DEV_CHAT=false removes /api/chat", async () => {
    expect((await request(app({ devChat: false })).post("/api/chat").send({ message: "Hi" })).status).toBe(404);
  });
});
