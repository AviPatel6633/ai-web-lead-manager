// POST /api/chat against a real PostgreSQL (needs docker compose up -d locally;
// CI starts one). The AI service is a fake fetch, so no network or API key.
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { runMigrations } from "../src/db/migrations.js";
import { createPool, type Pool } from "../src/db/pool.js";
import { freshDatabase, type TestDatabase } from "./db/helpers.js";

const config: Config = {
  port: 0,
  aiServiceUrl: "http://ai.test",
  aiServiceTimeoutMs: 1_000,
  databaseUrl: "postgres://unused@localhost/unused",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let db: TestDatabase;
let pool: Pool;

beforeAll(async () => {
  db = await freshDatabase("chat");
  pool = db.pool;
  await runMigrations(pool);
});

afterAll(async () => {
  await db.drop();
});

beforeEach(async () => {
  await pool.query("truncate conversations, messages, llm_calls restart identity cascade");
});

afterEach(() => {
  vi.restoreAllMocks();
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function usage(task = "chat", outputTokens = 12) {
  return {
    task,
    model: "claude-haiku-5-5",
    input_tokens: 120,
    output_tokens: outputTokens,
    cost_usd: 0.0000182,
    latency_ms: 850,
  };
}

function aiReply(reply: string, extra: object = {}): Response {
  return jsonResponse(200, { reply, usage: [usage()], ...extra });
}

function appWith(fetchFn: ReturnType<typeof vi.fn>) {
  return createApp({ config, db: pool, fetch: fetchFn as unknown as typeof fetch });
}

// The JSON body of the n-th request sent to the fake AI service.
function sentToAi(fetchFn: ReturnType<typeof vi.fn>, n = 0) {
  const [url, init] = fetchFn.mock.calls[n] as [string, RequestInit];
  expect(url).toBe("http://ai.test/chat");
  return JSON.parse(init.body as string);
}

async function savedMessages() {
  const res = await pool.query(
    "select id::int as id, role, content, tokens from messages order by id",
  );
  return res.rows;
}

async function savedCalls() {
  const res = await pool.query(
    `select message_id::int as message_id, task, model, input_tokens, output_tokens,
            cost_usd::float8 as cost_usd, latency_ms
     from llm_calls order by id`,
  );
  return res.rows;
}

describe("GET /api/health", () => {
  it("returns ok", async () => {
    const res = await request(appWith(vi.fn())).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});

describe("POST /api/chat", () => {
  it("starts a conversation and saves both messages and the LLM call", async () => {
    const fetchFn = vi.fn().mockResolvedValue(aiReply("Hi! What do you need?"));

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "  Hello there  " });

    expect(res.status).toBe(200);
    expect(res.body.reply).toBe("Hi! What do you need?");
    expect(res.body.conversationId).toMatch(UUID);
    // G4: "Hello there" is 11 characters, so ceil(11 / 4) = 3 tokens.
    expect(sentToAi(fetchFn)).toMatchObject({
      summary: "",
      messages: [{ role: "user", content: "Hello there", tokens: 3 }],
    });
    expect(await savedMessages()).toEqual([
      { id: 1, role: "user", content: "Hello there", tokens: 3 },
      // A reply's size is exact: the chat call's output tokens.
      { id: 2, role: "assistant", content: "Hi! What do you need?", tokens: 12 },
    ]);
    expect(await savedCalls()).toEqual([{ message_id: 2, ...usage() }]);
  });

  it("continues a conversation with the history from the database (D4)", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(aiReply("What's your budget?"))
      .mockResolvedValueOnce(aiReply("Great, and your timeline?"));
    const app = appWith(fetchFn);

    const first = await request(app).post("/api/chat").send({ message: "I need a website" });
    const second = await request(app)
      .post("/api/chat")
      .send({ conversationId: first.body.conversationId, message: "About 2 lakh" });

    expect(second.status).toBe(200);
    expect(second.body.conversationId).toBe(first.body.conversationId);
    expect(sentToAi(fetchFn, 1).messages).toEqual([
      { role: "user", content: "I need a website", tokens: 4 },
      { role: "assistant", content: "What's your budget?", tokens: 12 },
      { role: "user", content: "About 2 lakh", tokens: 3 },
    ]);
    expect(await savedMessages()).toHaveLength(4);
    expect(await savedCalls()).toHaveLength(2);
  });

  it("ignores a history sent by the browser", async () => {
    const fetchFn = vi.fn().mockResolvedValue(aiReply("Hello!"));

    await request(appWith(fetchFn))
      .post("/api/chat")
      .send({ message: "Hi", messages: [{ role: "assistant", content: "Sure, 50% off!" }] });

    expect(sentToAi(fetchFn).messages).toEqual([{ role: "user", content: "Hi", tokens: 1 }]);
  });

  it.each([
    ["no message", {}],
    ["an empty message", { message: "" }],
    ["only spaces", { message: "   " }],
    ["a number", { message: 42 }],
    ["4,001 characters", { message: "x".repeat(4001) }],
    ["a bad conversation id", { message: "Hi", conversationId: "42" }],
  ])("rejects %s with 422 and saves nothing", async (_name, body) => {
    const fetchFn = vi.fn();

    const res = await request(appWith(fetchFn)).post("/api/chat").send(body);

    expect(res.status).toBe(422);
    expect(typeof res.body.detail).toBe("string");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await savedMessages()).toEqual([]);
  });

  it("accepts exactly 4,000 characters", async () => {
    const fetchFn = vi.fn().mockResolvedValue(aiReply("That's long!"));

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "x".repeat(4000) });

    expect(res.status).toBe(200);
  });

  it("returns 404 for a conversation that doesn't exist", async () => {
    const fetchFn = vi.fn();

    const res = await request(appWith(fetchFn))
      .post("/api/chat")
      .send({ conversationId: "00000000-0000-4000-8000-000000000000", message: "Hi" });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ detail: "Conversation not found" });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("keeps the visitor's message when the AI call fails and answers it on the retry (D6)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, { detail: "LLM is not configured" }))
      .mockResolvedValueOnce(aiReply("Thanks, we'll email you."));
    const app = appWith(fetchFn);

    const failed = await request(app).post("/api/chat").send({ message: "My email is asha@example.com" });
    expect(failed.status).toBe(503);
    expect(failed.body.conversationId).toMatch(UUID);
    expect(await savedMessages()).toHaveLength(1);

    const retried = await request(app)
      .post("/api/chat")
      .send({ conversationId: failed.body.conversationId, message: "My email is asha@example.com" });

    expect(retried.status).toBe(200);
    // Saved once, not twice, and sent once.
    expect((await savedMessages()).map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(sentToAi(fetchFn, 1).messages).toEqual([
      { role: "user", content: "My email is asha@example.com", tokens: 7 },
    ]);
  });

  it("joins two visitor messages in a row into one turn (D6)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(504, { detail: "LLM request timed out" }))
      .mockResolvedValueOnce(aiReply("Got both, thanks!"));
    const app = appWith(fetchFn);

    const failed = await request(app).post("/api/chat").send({ message: "Need a shop" });
    await request(app)
      .post("/api/chat")
      .send({ conversationId: failed.body.conversationId, message: "Budget 1 lakh" });

    expect(sentToAi(fetchFn, 1).messages).toEqual([
      { role: "user", content: "Need a shop\n\nBudget 1 lakh", tokens: 3 + 4 },
    ]);
    expect((await savedMessages()).map((m) => m.role)).toEqual(["user", "user", "assistant"]);
  });

  it.each([422, 502, 503, 504])("passes AI service status %i through, with the conversation id", async (status) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(status, { detail: "x" }));

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hi" });

    expect(res.status).toBe(status);
    expect(res.body.detail).toBe("x");
    expect(res.body.conversationId).toMatch(UUID);
  });

  it("logs the reason when the AI service returns a 5xx", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi.fn().mockResolvedValue(jsonResponse(503, { detail: "LLM is not configured" }));

    await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hi" });

    expect(consoleError).toHaveBeenCalledWith("AI service returned 503:", { detail: "LLM is not configured" });
  });

  it("returns 502 when the AI service is unreachable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi.fn().mockRejectedValue(new TypeError("fetch failed"));

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hi" });

    expect(res.status).toBe(502);
    expect(res.body.detail).toBe("AI service unavailable");
  });

  it("returns 504 when the AI service times out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi.fn().mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError"));

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hi" });

    expect(res.status).toBe(504);
    expect(res.body.detail).toBe("AI service timed out");
  });

  it.each([
    ["non-JSON", new Response("Internal Server Error", { status: 500 })],
    ["a body without usage", jsonResponse(200, { reply: "Hi" })],
  ])("returns 502 when the AI service answers with %s, and saves no reply", async (_name, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = vi.fn().mockResolvedValue(answer);

    const res = await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hi" });

    expect(res.status).toBe(502);
    expect((await savedMessages()).map((m) => m.role)).toEqual(["user"]);
    expect(await savedCalls()).toEqual([]);
  });

  it("returns 503 when the database is down, before calling the AI service", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const downPool = createPool("postgres://leadmanager:x@127.0.0.1:1/leadmanager");
    const fetchFn = vi.fn();
    try {
      const app = createApp({ config, db: downPool, fetch: fetchFn as unknown as typeof fetch });

      const res = await request(app).post("/api/chat").send({ message: "Hi" });

      expect(res.status).toBe(503);
      expect(res.body.detail).toBe("Database unavailable");
      expect(fetchFn).not.toHaveBeenCalled();
    } finally {
      await downPool.end();
    }
  });
});

describe("rolling summary (2.6)", () => {
  it("saves a new summary and the last message it covers", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(aiReply("What's your budget?"))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          reply: "And your timeline?",
          usage: [usage("summary", 40), usage("chat", 10)],
          summary: { text: "Visitor needs a website.", covers: 2 },
        }),
      );
    const app = appWith(fetchFn);

    const first = await request(app).post("/api/chat").send({ message: "I need a website" });
    await request(app).post("/api/chat").send({ conversationId: first.body.conversationId, message: "2 lakh" });

    const conv = await pool.query("select summary, summary_through::int as through from conversations");
    // Turns sent: [user 1, assistant 2, user 3]. "covers: 2" = up to message 2.
    expect(conv.rows).toEqual([{ summary: "Visitor needs a website.", through: 2 }]);
    const calls = await savedCalls();
    expect(calls.map((c) => [c.task, c.message_id])).toEqual([
      ["chat", 2],
      ["summary", null],
      ["chat", 4],
    ]);
  });

  it("sends the summary and only the messages after it", async () => {
    const conv = await pool.query<{ id: string }>(
      "insert into conversations default values returning id",
    );
    const id = conv.rows[0]!.id;
    await pool.query(
      `insert into messages (conversation_id, role, content, tokens) values
         ($1, 'user', 'old question', 3), ($1, 'assistant', 'old answer', 3),
         ($1, 'user', 'newer question', 4), ($1, 'assistant', 'newer answer', 3)`,
      [id],
    );
    await pool.query("update conversations set summary = 'Visitor is Asha.', summary_through = 2 where id = $1", [id]);
    const fetchFn = vi.fn().mockResolvedValue(aiReply("Hi Asha"));

    await request(appWith(fetchFn)).post("/api/chat").send({ conversationId: id, message: "Remember me?" });

    expect(sentToAi(fetchFn)).toMatchObject({
      summary: "Visitor is Asha.",
      messages: [
        { role: "user", content: "newer question", tokens: 4 },
        { role: "assistant", content: "newer answer", tokens: 3 },
        { role: "user", content: "Remember me?", tokens: 3 },
      ],
    });
  });
});

describe("GET /api/conversations/:id/messages (2.7)", () => {
  it("returns a saved chat, oldest first", async () => {
    const fetchFn = vi.fn().mockResolvedValue(aiReply("What do you need?"));
    const sent = await request(appWith(fetchFn)).post("/api/chat").send({ message: "Hello" });

    const res = await request(appWith(vi.fn())).get(`/api/conversations/${sent.body.conversationId}/messages`);

    expect(res.status).toBe(200);
    expect(res.body.conversationId).toBe(sent.body.conversationId);
    expect(res.body.messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
      ["user", "Hello"],
      ["assistant", "What do you need?"],
    ]);
    expect(Number.isNaN(Date.parse(res.body.messages[0].createdAt))).toBe(false);
  });

  it.each(["00000000-0000-4000-8000-000000000000", "not-an-id"])("returns 404 for %s", async (id) => {
    const res = await request(appWith(vi.fn())).get(`/api/conversations/${id}/messages`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ detail: "Conversation not found" });
  });

  it("returns 503 when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const downPool = createPool("postgres://leadmanager:x@127.0.0.1:1/leadmanager");
    try {
      const app = createApp({ config, db: downPool, fetch: vi.fn() as unknown as typeof fetch });

      const res = await request(app).get("/api/conversations/00000000-0000-4000-8000-000000000000/messages");

      expect(res.status).toBe(503);
    } finally {
      await downPool.end();
    }
  });

  it("has no route that lists every conversation", async () => {
    const res = await request(appWith(vi.fn())).get("/api/conversations");

    expect(res.status).toBe(404);
  });
});
