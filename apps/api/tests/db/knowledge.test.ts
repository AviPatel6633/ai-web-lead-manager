// Knowledge base (Phase 5): upload, ingestion job, vector + keyword + hybrid search,
// grounded chat with citations, the internal search endpoint. Real PostgreSQL +
// pgvector; services/ai is a fake fetch.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { runOnce } from "../../src/jobs/worker.js";
import { keywordSearch, vectorSearch } from "../../src/knowledge/repository.js";
import { hybridSearch, reciprocalRankFusion } from "../../src/knowledge/search.js";
import { DEFAULT_ORG_ID } from "../../src/orgs/constants.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
let config: Config;

beforeAll(async () => {
  db = await freshDatabase("knowledge");
  pool = db.pool;
  await runMigrations(pool);
  config = {
    port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused",
    adminToken: "admin", internalToken: "internal", uploadDir: await mkdtemp(join(tmpdir(), "uploads-")),
  };
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate documents, chunks, conversations, messages, llm_calls, jobs restart identity cascade");
});

// A 1,024-number vector pointing along axis i (so similarity is easy to predict).
const axis = (i: number, j?: number) => Array.from({ length: 1024 }, (_, n) => (n === i || n === j ? 1 : 0));

const INGESTED = {
  title: "Bloom Dental FAQ",
  chunks: [
    { ord: 0, heading: "Prices", content: "Prices\nTeeth cleaning costs Rs 1,500.", tokens: 9, embedding: axis(0) },
    { ord: 1, heading: "Hours", content: "Hours\nOpen Monday to Saturday, 9 to 7.", tokens: 9, embedding: axis(1) },
    { ord: 2, heading: "Braces", content: "Braces\nMetal braces start at Rs 35,000.", tokens: 9, embedding: axis(2) },
  ],
  usage: [{ task: "embedding", provider: "fake", model: "hashed-bag-of-words", input_tokens: 27, output_tokens: 0, cost_usd: 0, latency_ms: 2 }],
};

// Answers by path, like services/ai would.
function aiFake(overrides: Record<string, (body: any) => unknown> = {}) {
  const routes: Record<string, (body: any) => unknown> = {
    "/documents/ingest": () => INGESTED,
    "/embed": () => ({ vectors: [axis(0)], usage: [] }),
    "/rerank": (b: any) => ({ results: b.documents.map((_: string, i: number) => ({ index: i, score: 1 - i / 10 })).slice(0, b.top_k), usage: [] }),
    "/chat": () => ({ reply: "Cleaning costs Rs 1,500 [1].", usage: [{ task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0, latency_ms: 1 }], citations: ["1"] }),
    ...overrides,
  };
  return vi.fn(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const handler = routes[path];
    if (!handler) throw new Error(`unexpected ${path}`);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const out = handler(body);
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200 });
  }) as unknown as typeof fetch & { mock: any };
}

async function upload(app: ReturnType<typeof createApp>, filename = "faq.md", text = "# Bloom Dental FAQ") {
  return request(app)
    .post("/api/documents")
    .set("authorization", "Bearer admin")
    .send({ filename, content_base64: Buffer.from(text).toString("base64") });
}

async function ingestOne(fetchFn = aiFake()) {
  const app = createApp({ config, db: pool, fetch: fetchFn });
  const res = await upload(app);
  await runOnce({ config, db: pool, fetch: fetchFn }, { idleMinutes: 10 });
  return { app, id: res.body.id as string, fetchFn };
}

describe("upload and ingestion", () => {
  it("stores the file, queues ingestion, and saves the chunks with vectors", async () => {
    const { app, id } = await ingestOne();
    const docs = await request(app).get("/api/documents").set("authorization", "Bearer admin");
    expect(docs.body.documents[0]).toMatchObject({ id, title: "Bloom Dental FAQ", status: "ready", chunk_count: 3 });
    const chunks = await pool.query("select ord, heading, vector_dims(embedding) as dims from chunks order by ord");
    expect(chunks.rows).toEqual([
      { ord: 0, heading: "Prices", dims: 1024 }, { ord: 1, heading: "Hours", dims: 1024 }, { ord: 2, heading: "Braces", dims: 1024 },
    ]);
    expect((await pool.query("select task, provider from llm_calls")).rows).toEqual([{ task: "embedding", provider: "fake" }]);
  });

  it("the same file twice is one document", async () => {
    const app = createApp({ config, db: pool, fetch: aiFake() });
    const first = await upload(app);
    const second = await upload(app);
    expect(first.status).toBe(202);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
  });

  it("refuses unknown types, empty files and missing tokens", async () => {
    const app = createApp({ config, db: pool, fetch: aiFake() });
    expect((await upload(app, "virus.exe")).status).toBe(415);
    expect((await upload(app, "a.md", "")).status).toBe(413);
    expect((await request(app).post("/api/documents").send({})).status).toBe(401);
  });

  it("an unreadable file is marked failed without retrying", async () => {
    const fetchFn = aiFake({ "/documents/ingest": () => new Response(JSON.stringify({ detail: "The file could not be read" }), { status: 422 }) });
    const { app } = await ingestOne(fetchFn);
    const docs = await request(app).get("/api/documents").set("authorization", "Bearer admin");
    expect(docs.body.documents[0]).toMatchObject({ status: "failed", error: "The file could not be read" });
  });
});

describe("search", () => {
  it("vector search ranks by cosine similarity", async () => {
    await ingestOne();
    const hits = await vectorSearch(pool, DEFAULT_ORG_ID, axis(1, 1023), 2);
    expect(hits[0]!.heading).toBe("Hours");
    expect(hits[0]!.score).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it("keyword search finds exact words", async () => {
    await ingestOne();
    const hits = await keywordSearch(pool, DEFAULT_ORG_ID, "braces", 5);
    expect(hits.map((h) => h.heading)).toEqual(["Braces"]);
  });

  it("reciprocal rank fusion rewards chunks found by both", () => {
    const a = { id: "a", document_id: "d", title: "", heading: null, content: "", score: 0 };
    const b = { ...a, id: "b" };
    const c = { ...a, id: "c" };
    expect(reciprocalRankFusion([[a, b], [b, c]]).map((h) => h.id)).toEqual(["b", "a", "c"]);
  });

  it("hybrid search embeds, fuses, reranks and returns the top k", async () => {
    await ingestOne();
    const fetchFn = aiFake({ "/embed": () => ({ vectors: [axis(2)], usage: [{ task: "embedding", provider: "fake", model: "m", input_tokens: 2, output_tokens: 0, cost_usd: 0, latency_ms: 1 }] }) });
    const result = await hybridSearch({ config, db: pool, fetch: fetchFn }, DEFAULT_ORG_ID, "braces price", 2);
    expect(result.chunks[0]!.heading).toBe("Braces");
    expect(result.chunks).toHaveLength(2);
    expect(result.usage.map((u) => u.task)).toEqual(["embedding"]);
  });
});

describe("grounded chat (5.9)", () => {
  it("sends the found chunks with the turn and saves the reply's citations", async () => {
    const { fetchFn } = await ingestOne();
    const app = createApp({ config, db: pool, fetch: fetchFn });
    const res = await request(app).post("/api/chat").send({ message: "How much is teeth cleaning?" });
    expect(res.status).toBe(200);
    const chatCall = fetchFn.mock.calls.find((c: any[]) => String(c[0]).endsWith("/chat"));
    const sent = JSON.parse(chatCall[1].body);
    expect(sent.context[0]).toMatchObject({ heading: "Prices", title: "Bloom Dental FAQ" });
    const saved = await pool.query("select citations from messages where role = 'assistant'");
    expect(saved.rows[0].citations).toEqual(["1"]);
  });

  it("a failed search still gets a reply", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { } = await ingestOne();
    const fetchFn = aiFake({ "/embed": () => new Response("{}", { status: 503 }) });
    const res = await request(createApp({ config, db: pool, fetch: fetchFn })).post("/api/chat").send({ message: "Hi" });
    expect(res.status).toBe(200);
  });

  it("tool mode sends a search scope instead of chunks", async () => {
    const { fetchFn } = await ingestOne();
    const app = createApp({ config: { ...config, knowledgeMode: "tool" }, db: pool, fetch: fetchFn });
    await request(app).post("/api/chat").send({ message: "Hours?" });
    const chatCall = fetchFn.mock.calls.find((c: any[]) => String(c[0]).endsWith("/chat"));
    expect(JSON.parse(chatCall[1].body)).toMatchObject({ context: [], search_scope: DEFAULT_ORG_ID });
  });
});

describe("internal search for the model's search tool (5.11)", () => {
  it("needs the internal token and returns chunks", async () => {
    const { fetchFn } = await ingestOne();
    const app = createApp({ config, db: pool, fetch: fetchFn });
    expect((await request(app).post("/api/internal/search").send({ query: "price" })).status).toBe(401);
    const ok = await request(app).post("/api/internal/search").set("x-internal-token", "internal").send({ scope: DEFAULT_ORG_ID, query: "cleaning price", k: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.chunks).toHaveLength(1);
    expect(Object.keys(ok.body.chunks[0]).sort()).toEqual(["content", "heading", "id", "title"]);
  });

  it("never searches another organization's documents (7.4)", async () => {
    const { fetchFn } = await ingestOne();
    const other = await pool.query("insert into organizations (name, slug) values ('Other', 'other') returning id");
    const app = createApp({ config, db: pool, fetch: fetchFn });
    const res = await request(app).post("/api/internal/search").set("x-internal-token", "internal")
      .send({ scope: other.rows[0].id, query: "cleaning price" });
    expect(res.body.chunks).toEqual([]);
    expect(await keywordSearch(pool, other.rows[0].id, "braces", 5)).toEqual([]);
    expect((await request(app).post("/api/internal/search").set("x-internal-token", "internal").send({ query: "x" })).status).toBe(422);
  });
});
