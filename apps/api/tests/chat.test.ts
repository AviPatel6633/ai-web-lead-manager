import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";

const config: Config = {
  port: 0,
  aiServiceUrl: "http://ai.test",
  aiServiceTimeoutMs: 1_000,
  databaseUrl: "postgres://unused@localhost/unused",
};

const messages = [{ role: "user", content: "Hi, I need a website" }];

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  it("returns ok", async () => {
    const res = await request(createApp({ config })).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });
});

describe("POST /api/chat", () => {
  it("forwards messages to the AI service and returns its reply", async () => {
    const fakeFetch = vi.fn().mockResolvedValue(jsonResponse(200, { reply: "Hello!" }));
    const app = createApp({ config, fetch: fakeFetch });

    const res = await request(app).post("/api/chat").send({ messages });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reply: "Hello!" });
    const [url, init] = fakeFetch.mock.calls[0];
    expect(url).toBe("http://ai.test/chat");
    expect(JSON.parse(init.body)).toEqual({ messages });
  });

  it.each([422, 502, 503, 504])("passes AI service status %i through", async (status) => {
    const fakeFetch = vi.fn().mockResolvedValue(jsonResponse(status, { detail: "x" }));
    const res = await request(createApp({ config, fetch: fakeFetch }))
      .post("/api/chat")
      .send({ messages });

    expect(res.status).toBe(status);
    expect(res.body).toEqual({ detail: "x" });
  });

  it("logs the reason when the AI service returns a 5xx", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const fakeFetch = vi
      .fn()
      .mockResolvedValue(jsonResponse(503, { detail: "LLM is not configured" }));
    await request(createApp({ config, fetch: fakeFetch })).post("/api/chat").send({ messages });

    expect(consoleError).toHaveBeenCalledWith("AI service returned 503:", {
      detail: "LLM is not configured",
    });
  });

  it("returns 502 when the AI service is unreachable", async () => {
    const fakeFetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const res = await request(createApp({ config, fetch: fakeFetch }))
      .post("/api/chat")
      .send({ messages });

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ detail: "AI service unavailable" });
  });

  it("returns 504 when the AI service times out", async () => {
    const fakeFetch = vi
      .fn()
      .mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError"));
    const res = await request(createApp({ config, fetch: fakeFetch }))
      .post("/api/chat")
      .send({ messages });

    expect(res.status).toBe(504);
    expect(res.body).toEqual({ detail: "AI service timed out" });
  });

  it("returns 502 when the AI service answers with non-JSON", async () => {
    const fakeFetch = vi.fn().mockResolvedValue(new Response("Internal Server Error", { status: 500 }));
    const res = await request(createApp({ config, fetch: fakeFetch }))
      .post("/api/chat")
      .send({ messages });

    expect(res.status).toBe(502);
  });
});
