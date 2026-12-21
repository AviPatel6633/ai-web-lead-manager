// POST /api/chat/stream (3.4): SSE forwarded chunk by chunk, saved at the end,
// errors as events, and a stopped reply kept. Fake AI service, real PostgreSQL.
import type { AddressInfo } from "node:net";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { partialUsage } from "../src/chat/routes.js";
import { readSse } from "../src/chat/sse.js";
import type { Config } from "../src/config.js";
import { runMigrations } from "../src/db/migrations.js";
import type { Pool } from "../src/db/pool.js";
import { freshDatabase, type TestDatabase } from "./db/helpers.js";

const config: Config = {
  port: 0,
  aiServiceUrl: "http://ai.test",
  aiServiceTimeoutMs: 2_000,
  databaseUrl: "postgres://unused@localhost/unused",
};

let db: TestDatabase;
let pool: Pool;

beforeAll(async () => {
  db = await freshDatabase("chatstream");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate conversations, messages, llm_calls, safety_events restart identity cascade");
});

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const START = { provider: "anthropic", model: "claude-haiku-5-5", input_tokens: 400, price_input_per_mtok: 0.1, price_output_per_mtok: 0.5 };
const USAGE = { task: "chat", provider: "openai", model: "gpt-5-mini", input_tokens: 400, output_tokens: 6, cost_usd: 0.00005, latency_ms: 900, time_to_first_token_ms: 300 };

// A streamed Response whose chunks arrive one by one (split mid-event on purpose).
function streamed(chunks: string[], delayMs = 0): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const c of chunks) {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        controller.enqueue(enc.encode(c));
      }
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function parse(text: string): Array<[string, any]> {
  return text.trim().split("\n\n").map((b) => {
    const lines = Object.fromEntries(b.split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2)]));
    return [lines.event, JSON.parse(lines.data)];
  });
}

describe("POST /api/chat/stream", () => {
  it("forwards deltas, then saves the reply and its call with the provider", async () => {
    const full = sse("start", START) + sse("delta", { text: "Hello " }) + sse("delta", { text: "there" }) +
      sse("done", { reply: "Hello there", usage: [USAGE], summary: null });
    let sentBody: any;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      sentBody = JSON.parse(String(init.body));
      return streamed([full.slice(0, 50), full.slice(50, 120), full.slice(120)]);
    }) as typeof fetch;
    const app = createApp({ config, db: pool, fetch: fetchFn });

    const res = await request(app).post("/api/chat/stream").send({ message: "Hi" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    const events = parse(res.text);
    expect(events.map((e) => e[0])).toEqual(["meta", "delta", "delta", "done"]);
    const id = events[0][1].conversationId;
    expect(events.at(-1)![1]).toEqual({ conversationId: id });
    expect(sentBody.messages).toEqual([{ role: "user", content: "Hi", tokens: 1 }]);

    const msgs = await pool.query("select role, content, tokens from messages order by id");
    expect(msgs.rows).toEqual([
      { role: "user", content: "Hi", tokens: 1 },
      { role: "assistant", content: "Hello there", tokens: 6 },
    ]);
    const calls = await pool.query("select provider, model, time_to_first_token_ms from llm_calls");
    expect(calls.rows).toEqual([{ provider: "openai", model: "gpt-5-mini", time_to_first_token_ms: 300 }]);
  });

  it("forwards a replaced reply and saves the safe text and its safety flags", async () => {
    const safe = "I'll leave the exact price to our team.";
    const full = sse("start", START) + sse("delta", { text: "Only $5!" }) + sse("replace", { text: safe }) +
      sse("done", { reply: safe, usage: [USAGE], summary: null, safety: [{ kind: "invented_price", detail: { prices: ["$5"] } }, { kind: "made_up" }] });
    const fetchFn = (async () => streamed([full])) as typeof fetch;
    const res = await request(createApp({ config, db: pool, fetch: fetchFn })).post("/api/chat/stream").send({ message: "Price?" });
    const events = parse(res.text);
    expect(events.map((e) => e[0])).toEqual(["meta", "delta", "replace", "done"]);
    expect(events[2][1]).toEqual({ text: safe });
    const msgs = await pool.query("select content from messages where role = 'assistant'");
    expect(msgs.rows).toEqual([{ content: safe }]);
    const flags = await pool.query("select kind, detail, website_id from safety_events");
    expect(flags.rows).toEqual([{ kind: "invented_price", detail: { prices: ["$5"] }, website_id: null }]);
  });

  it("turns an AI service HTTP error into an error event, keeping the visitor message", async () => {
    const fetchFn = (async () => new Response(JSON.stringify({ detail: "LLM is not configured" }), { status: 503 })) as typeof fetch;
    const res = await request(createApp({ config, db: pool, fetch: fetchFn })).post("/api/chat/stream").send({ message: "Hi" });
    const events = parse(res.text);
    expect(events.at(-1)![0]).toBe("error");
    expect(events.at(-1)![1]).toMatchObject({ status: 503, detail: "LLM is not configured" });
    expect((await pool.query("select count(*)::int as n from messages")).rows[0].n).toBe(1);
  });

  it("saves the partial reply when the stream fails after some tokens", async () => {
    const fetchFn = (async () =>
      streamed([sse("start", START), sse("delta", { text: "Our prices " }), sse("error", { status: 502, detail: "LLM request failed" })])) as typeof fetch;
    const res = await request(createApp({ config, db: pool, fetch: fetchFn })).post("/api/chat/stream").send({ message: "Prices?" });
    const events = parse(res.text);
    expect(events.map((e) => e[0])).toEqual(["meta", "delta", "error"]);
    const reply = await pool.query("select content from messages where role = 'assistant'");
    expect(reply.rows).toEqual([{ content: "Our prices " }]);
    const call = await pool.query("select input_tokens, output_tokens from llm_calls");
    expect(call.rows).toEqual([{ input_tokens: 400, output_tokens: 3 }]);
  });

  it("reports a stream that ends without done", async () => {
    const fetchFn = (async () => streamed([sse("start", START), sse("delta", { text: "Hi" })])) as typeof fetch;
    const res = await request(createApp({ config, db: pool, fetch: fetchFn })).post("/api/chat/stream").send({ message: "Hi" });
    expect(parse(res.text).at(-1)![1]).toMatchObject({ status: 502, detail: "AI service stream ended early" });
  });

  it("keeps what the visitor saw when they press Stop, and aborts the AI call", async () => {
    let upstreamSignal: AbortSignal | undefined;
    const fetchFn = (async (_u: string, init: RequestInit) => {
      upstreamSignal = init.signal ?? undefined;
      const enc = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode(sse("start", START) + sse("delta", { text: "Let me " })));
          init.signal?.addEventListener("abort", () => controller.error(init.signal!.reason));
        },
      });
      return new Response(body, { status: 200 });
    }) as typeof fetch;
    const server = createApp({ config, db: pool, fetch: fetchFn }).listen(0);
    const { port } = server.address() as AddressInfo;
    try {
      const stop = new AbortController();
      const res = await fetch(`http://127.0.0.1:${port}/api/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "Hello" }),
        signal: stop.signal,
      });
      const seen: string[] = [];
      try {
        for await (const ev of readSse(res.body!)) {
          seen.push(ev.event);
          if (ev.event === "delta") stop.abort();
        }
      } catch {
        // the abort ends the read
      }
      expect(seen).toEqual(["meta", "delta"]);
      for (let i = 0; i < 50 && (await pool.query("select 1 from messages where role='assistant'")).rowCount === 0; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(upstreamSignal?.aborted).toBe(true);
      const reply = await pool.query("select content from messages where role = 'assistant'");
      expect(reply.rows).toEqual([{ content: "Let me " }]);
    } finally {
      server.close();
    }
  });
});

describe("partialUsage", () => {
  it("costs the input from start and estimates the output", () => {
    const u = partialUsage(START, "x".repeat(40), performance.now())!;
    expect(u.input_tokens).toBe(400);
    expect(u.output_tokens).toBe(10);
    expect(u.cost_usd).toBeCloseTo((400 * 0.1 + 10 * 0.5) / 1e6, 12);
  });
  it("is null without a start event", () => {
    expect(partialUsage(null, "abc", 0)).toBeNull();
  });
});
