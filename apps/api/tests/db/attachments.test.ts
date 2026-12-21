// Visitor attachments (6.11): saved, read by the AI service, kept as a visitor
// message (so lead extraction sees it) and scoped to the website.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { MemoryLimiter } from "../../src/security/rateLimit.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let dir: string;
let config: Config;

beforeAll(async () => {
  db = await freshDatabase("attachments");
  pool = db.pool;
  await runMigrations(pool);
  dir = await mkdtemp(join(tmpdir(), "lm-attach-"));
  config = { port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused", adminToken: "admin", uploadDir: dir };
});
afterAll(async () => {
  await db.drop();
  await rm(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await pool.query("truncate websites, conversations, messages, llm_calls, safety_events, attachments restart identity cascade");
});

const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(32)]);
const READ = {
  text: "Wants 3 shop signs, budget Rs 40,000.",
  method: "model",
  usage: [{ task: "attachment", model: "m", input_tokens: 900, output_tokens: 40, cost_usd: 0.0001, latency_ms: 800, prompt_version: "attachment@v1" }],
  safety: [{ kind: "indirect_injection", detail: { file: "sign.png" } }],
};

function appWith(reply: object = READ, status = 200, seen: unknown[] = []) {
  const fetchFn = (async (_url: string, init: RequestInit) => {
    seen.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(reply), { status });
  }) as typeof fetch;
  return createApp({ config, db: pool, fetch: fetchFn, limiter: new MemoryLimiter() });
}

const upload = (bytes: Buffer, extra: object = {}) => ({
  filename: "sign.png", media_type: "image/png", content_base64: bytes.toString("base64"), ...extra,
});

describe("POST /api/attachments (6.11)", () => {
  it("saves the file, keeps what it says as a visitor message, and records the call and flags", async () => {
    const seen: any[] = [];
    const res = await request(appWith(READ, 200, seen)).post("/api/attachments").send(upload(PNG));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ filename: "sign.png", text: READ.text });
    expect(seen[0]).toMatchObject({ filename: "sign.png", media_type: "image/png" });

    const id = res.body.conversationId;
    const msgs = await pool.query("select role, content from messages where conversation_id = $1", [id]);
    expect(msgs.rows).toEqual([{ role: "user", content: "[Attached file: sign.png]\nWants 3 shop signs, budget Rs 40,000." }]);
    const a = await pool.query("select filename, media_type, storage_path, extracted_text from attachments");
    expect(a.rows[0]).toMatchObject({ filename: "sign.png", media_type: "image/png", extracted_text: READ.text });
    expect(await readFile(a.rows[0].storage_path)).toEqual(PNG);
    const calls = await pool.query("select task, prompt_version, message_id from llm_calls");
    expect(calls.rows).toEqual([{ task: "attachment", prompt_version: "attachment@v1", message_id: null }]);
    expect((await pool.query("select kind from safety_events")).rows).toEqual([{ kind: "indirect_injection" }]);
  });

  it("refuses other file types, files whose bytes don't match, and big files", async () => {
    const a = appWith();
    expect((await request(a).post("/api/attachments").send(upload(PNG, { media_type: "text/html" }))).status).toBe(415);
    expect((await request(a).post("/api/attachments").send(upload(Buffer.from("MZ not a picture")))).status).toBe(415);
    const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
    expect((await request(a).post("/api/attachments").send(upload(big))).status).toBe(413);
    expect((await pool.query("select count(*)::int as n from attachments")).rows[0].n).toBe(0);
  });

  it("reports a file the AI service couldn't read, keeping the conversation", async () => {
    const res = await request(appWith({ detail: "bad" }, 422)).post("/api/attachments").send(upload(PNG));
    expect(res.status).toBe(422);
    expect(res.body.conversationId).toBeTruthy();
    expect((await pool.query("select count(*)::int as n from messages")).rows[0].n).toBe(0);
  });

  it("works through a site key, scoped to that website", async () => {
    const a = appWith();
    const w = await request(a).post("/api/websites").set("authorization", "Bearer admin").send({ name: "Sign Shop" });
    const res = await request(a).post(`/api/public/${w.body.site_key}/attachments`).send(upload(PNG));
    expect(res.status).toBe(201);
    const conv = await pool.query("select website_id from conversations where id = $1", [res.body.conversationId]);
    expect(conv.rows[0].website_id).toBe(w.body.id);
    // The internal page can't add files to a website's conversation.
    const other = await request(a).post("/api/attachments").send(upload(PNG, { conversationId: res.body.conversationId }));
    expect(other.status).toBe(404);
  });
});
