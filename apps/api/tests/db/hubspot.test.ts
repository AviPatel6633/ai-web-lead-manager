// HubSpot (9.8): OAuth connect with a one-time state, tokens encrypted at rest
// and refreshed, and leads synced as contacts with a note. HubSpot is faked.
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { hashPassword } from "../../src/auth/password.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { decrypt, encrypt, parseKey } from "../../src/integrations/crypto.js";
import { contactProperties, syncLead } from "../../src/integrations/hubspot.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let orgId: string;
const KEY = "ab".repeat(32);
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused", appUrl: "https://app.example",
  hubspotClientId: "client-1", hubspotClientSecret: "secret-1", integrationsKey: KEY,
};
const HEADER = { "x-requested-with": "lead-manager" };

beforeAll(async () => {
  db = await freshDatabase("hubspot");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate users, sessions, memberships, conversations, messages, leads, integrations, oauth_states, jobs restart identity cascade");
  await pool.query("delete from organizations where slug <> 'default'");
  orgId = (await pool.query(`insert into organizations (name, slug, features) values ('Alpha', 'alpha', '{"crm": true}') returning id`)).rows[0].id;
});

// A fake HubSpot that records every call.
function fakeHubSpot(existingContact: string | null = null) {
  const calls: Array<{ method: string; url: string; body: any }> = [];
  const fn = (async (url: string, init: RequestInit = {}) => {
    const body = init.body ? (String(init.body).startsWith("{") ? JSON.parse(String(init.body)) : Object.fromEntries(new URLSearchParams(String(init.body)))) : null;
    calls.push({ method: init.method ?? "GET", url, body });
    const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
    if (url.endsWith("/oauth/v1/token")) return json({ access_token: `at-${calls.length}`, refresh_token: "rt-1", expires_in: 1800 });
    if (url.includes("/oauth/v1/access-tokens/")) return json({ hub_id: 4242 });
    if (url.endsWith("/contacts/search")) return json({ results: existingContact ? [{ id: existingContact }] : [] });
    if (url.endsWith("/crm/v3/objects/contacts")) return json({ id: "c-new" }, 201);
    if (url.includes("/crm/v3/objects/contacts/")) return json({ id: existingContact });
    if (url.endsWith("/crm/v3/objects/notes")) return json({ id: "n-1" }, 201);
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  return { fn, calls };
}

async function owner(a: ReturnType<typeof createApp>) {
  const u = await pool.query("insert into users (email, password_hash) values ('olga@alpha.example', $1) returning id", [await hashPassword("correct horse battery")]);
  await pool.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [orgId, u.rows[0].id]);
  const agent = request.agent(a);
  await agent.post("/api/auth/login").set(HEADER).send({ email: "olga@alpha.example", password: "correct horse battery" });
  return agent;
}

describe("token encryption", () => {
  it("round-trips and detects tampering", () => {
    const key = parseKey(KEY)!;
    const sealed = encrypt(key, "secret-token");
    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain("secret-token");
    expect(decrypt(key, sealed)).toBe("secret-token");
    const broken = sealed.slice(0, -4) + "AAAA";
    expect(() => decrypt(key, broken)).toThrow();
    expect(parseKey("too-short")).toBeNull();
  });
});

describe("OAuth connect", () => {
  it("connects with a one-time state and stores the tokens encrypted", async () => {
    const hs = fakeHubSpot();
    const a = createApp({ config, db: pool, fetch: hs.fn, limiter: new MemoryLimiter() });
    const agent = await owner(a);
    const start = await agent.post("/api/app/integrations/hubspot/connect").set(HEADER);
    const url = new URL(start.body.url);
    expect(url.origin + url.pathname).toBe("https://app.hubspot.com/oauth/authorize");
    expect(url.searchParams.get("redirect_uri")).toBe("https://app.example/api/integrations/hubspot/callback");
    const state = url.searchParams.get("state")!;

    // Someone else's browser (no session) can't finish it.
    expect((await request(a).get(`/api/integrations/hubspot/callback?code=x&state=${state}`)).status).toBe(401);
    const done = await agent.get(`/api/integrations/hubspot/callback?code=the-code&state=${state}`);
    expect(done.status).toBe(302);
    expect(done.headers.location).toBe("https://app.example/app/integrations?hubspot=connected");
    expect(hs.calls[0]!.body).toMatchObject({ grant_type: "authorization_code", code: "the-code", client_secret: "secret-1" });

    const row = (await pool.query("select access_token_enc, account_id from integrations")).rows[0];
    expect(row.account_id).toBe("4242");
    expect(row.access_token_enc).not.toContain("at-");
    const status = await agent.get("/api/app/integrations");
    expect(status.body.hubspot).toMatchObject({ configured: true, connected: true, account_id: "4242" });
    expect(JSON.stringify(status.body)).not.toContain("token");

    // The same state can't be used twice.
    const again = await agent.get(`/api/integrations/hubspot/callback?code=x&state=${state}`);
    expect(again.headers.location).toBe("https://app.example/app/integrations?hubspot=failed");
  });
});

describe("lead sync", () => {
  async function connectedLead(email: string | null) {
    const k = parseKey(KEY)!;
    await pool.query(
      "insert into integrations (org_id, provider, access_token_enc, refresh_token_enc, expires_at) values ($1, 'hubspot', $2, $3, now() + interval '1 hour')",
      [orgId, encrypt(k, "at-live"), encrypt(k, "rt-live")],
    );
    const c = await pool.query("insert into conversations (org_id) values ($1) returning id", [orgId]);
    const l = await pool.query(
      "insert into leads (conversation_id, name, company, email, need, budget, score, summary) values ($1, 'Asha', 'Candle Co', $2, 'online shop', '2 lakh', 85, 'Wants a shop before Diwali') returning id",
      [c.rows[0].id, email],
    );
    return l.rows[0].id as string;
  }

  it("creates a contact with a note the first time", async () => {
    const id = await connectedLead("asha@candle.example");
    const hs = fakeHubSpot();
    expect(await syncLead({ config, db: pool, fetch: hs.fn }, id)).toBe("created");
    const create = hs.calls.find((c) => c.url.endsWith("/crm/v3/objects/contacts"))!;
    expect(create.body.properties).toEqual({ lifecyclestage: "lead", email: "asha@candle.example", firstname: "Asha", company: "Candle Co" });
    const note = hs.calls.find((c) => c.url.endsWith("/notes"))!;
    expect(note.body.properties.hs_note_body).toContain("Wants a shop before Diwali");
    expect(note.body.associations[0].to.id).toBe("c-new");
    expect((await pool.query("select crm_id from leads where id = $1", [id])).rows[0].crm_id).toBe("c-new");
  });

  it("updates the existing contact with the same email", async () => {
    const id = await connectedLead("asha@candle.example");
    const hs = fakeHubSpot("c-77");
    expect(await syncLead({ config, db: pool, fetch: hs.fn }, id)).toBe("updated");
    expect(hs.calls.some((c) => c.method === "PATCH" && c.url.endsWith("/contacts/c-77"))).toBe(true);
    expect(hs.calls.some((c) => c.url.endsWith("/notes"))).toBe(false);
  });

  it("refreshes an expiring token first", async () => {
    const id = await connectedLead("asha@candle.example");
    await pool.query("update integrations set expires_at = now()");
    const hs = fakeHubSpot();
    await syncLead({ config, db: pool, fetch: hs.fn }, id);
    expect(hs.calls[0]!.body).toMatchObject({ grant_type: "refresh_token", refresh_token: "rt-live" });
    expect(hs.calls[1]!.url).toContain("/contacts/search");
  });

  it("skips leads with no way to reach them", async () => {
    const id = await connectedLead(null);
    const hs = fakeHubSpot();
    expect(await syncLead({ config, db: pool, fetch: hs.fn }, id)).toBe("skipped");
    expect(hs.calls).toEqual([]);
    expect(contactProperties({ name: "x".repeat(200) }).firstname).toHaveLength(100);
  });
});
