// The pure parts of the chat feature: no database or network needed.
import { describe, expect, it } from "vitest";
import { estimateTokens, toHistory, type SavedMessage } from "../src/chat/history.js";
import { parseAiReply, parseChatInput } from "../src/chat/routes.js";

const msg = (id: number, role: "user" | "assistant", content: string, tokens = 1): SavedMessage => ({
  id: String(id),
  role,
  content,
  tokens,
});

describe("estimateTokens (G4)", () => {
  it.each([
    ["", 0],
    ["Hi", 1],
    ["abcd", 1],
    ["abcde", 2],
    ["I need a website", 4],
  ])("%j is about %i token(s)", (text, tokens) => {
    expect(estimateTokens(text)).toBe(tokens);
  });
});

describe("toHistory", () => {
  it("keeps alternating turns as they are, with the last id of each", () => {
    expect(toHistory([msg(1, "user", "Hi"), msg(2, "assistant", "Hello")])).toEqual([
      { role: "user", content: "Hi", tokens: 1, lastId: "1" },
      { role: "assistant", content: "Hello", tokens: 1, lastId: "2" },
    ]);
  });

  it("joins messages in a row from the same side", () => {
    expect(toHistory([msg(1, "user", "Need a shop", 3), msg(2, "user", "Budget 1 lakh", 4)])).toEqual([
      { role: "user", content: "Need a shop\n\nBudget 1 lakh", tokens: 7, lastId: "2" },
    ]);
  });

  it("skips a reply at the very start", () => {
    expect(toHistory([msg(5, "assistant", "Earlier answer"), msg(6, "user", "Next question")])).toEqual([
      { role: "user", content: "Next question", tokens: 1, lastId: "6" },
    ]);
  });

  it("returns nothing for no messages", () => {
    expect(toHistory([])).toEqual([]);
  });
});

describe("parseChatInput", () => {
  it("accepts a new chat and trims the message", () => {
    expect(parseChatInput({ message: "  Hi  " })).toEqual({ conversationId: null, message: "Hi", pageUrl: null });
  });

  it("accepts an existing conversation id", () => {
    const id = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
    expect(parseChatInput({ conversationId: id, message: "Hi", pageUrl: null })).toEqual({ conversationId: id, message: "Hi", pageUrl: null });
  });

  it.each([null, undefined, "text", 42])("rejects a body of %j", (body) => {
    expect(parseChatInput(body)).toHaveProperty("error");
  });
});

describe("parseAiReply", () => {
  const usage = { task: "chat", model: "m", input_tokens: 1, output_tokens: 1, cost_usd: 0, latency_ms: 1 };

  it("accepts a reply with usage, with or without a summary", () => {
    expect(parseAiReply({ reply: "Hi", usage: [usage] })).not.toBeNull();
    expect(parseAiReply({ reply: "Hi", usage: [usage], summary: null })).not.toBeNull();
    expect(parseAiReply({ reply: "Hi", usage: [usage], summary: { text: "s", covers: 2 } })).not.toBeNull();
  });

  it.each([
    ["no reply", { usage: [usage] }],
    ["no usage", { reply: "Hi" }],
    ["usage with a missing field", { reply: "Hi", usage: [{ ...usage, model: undefined }] }],
    ["tokens that aren't whole numbers", { reply: "Hi", usage: [{ ...usage, input_tokens: 1.5 }] }],
    ["a summary covering 0 turns", { reply: "Hi", usage: [usage], summary: { text: "s", covers: 0 } }],
  ])("rejects %s", (_name, body) => {
    expect(parseAiReply(body)).toBeNull();
  });
});

describe("parseChatInput pageUrl (6.3)", () => {
  it("keeps an http(s) page address and drops anything else", () => {
    expect(parseChatInput({ message: "Hi", pageUrl: "https://shop.example/pricing?x=1" })).toMatchObject({ pageUrl: "https://shop.example/pricing?x=1" });
    expect(parseChatInput({ message: "Hi", pageUrl: "javascript:alert(1)" })).toMatchObject({ pageUrl: null });
  });
});
