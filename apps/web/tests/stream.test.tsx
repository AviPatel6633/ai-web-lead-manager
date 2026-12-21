// Streaming replies and the Stop button (3.5).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { App } from "../src/App";
import { MESSAGES } from "../src/api";

const ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function send(text: string) {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

// A streamed answer whose chunks the test releases one at a time.
function controllableStream() {
  const enc = new TextEncoder();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  let signal: AbortSignal | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      signal?.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }),
  );
  return {
    push: (chunk: string) => controller.enqueue(enc.encode(chunk)),
    end: () => controller.close(),
    aborted: () => signal?.aborted ?? false,
  };
}

describe("streaming chat (3.5)", () => {
  it("shows the reply growing word by word, then keeps it", async () => {
    const s = controllableStream();
    render(<App />);
    send("Hello");
    s.push(sse("meta", { conversationId: ID }) + sse("delta", { text: "Hi " }));
    expect(await screen.findByText("Hi")).toBeTruthy();
    s.push(sse("delta", { text: "there!" }));
    expect(await screen.findByText("Hi there!")).toBeTruthy();
    s.push(sse("done", { conversationId: ID }));
    s.end();
    await screen.findByRole("button", { name: "Send" });
    expect(screen.getByText("Hi there!", { selector: "li" })).toBeTruthy();
    expect(localStorage.getItem("leadManager.currentChat")).toBe(ID);
  });

  it("swaps the shown reply when a guardrail replaces it (6.10)", async () => {
    const s = controllableStream();
    render(<App />);
    send("Price?");
    s.push(sse("meta", { conversationId: ID }) + sse("delta", { text: "Only $5 today" }));
    await screen.findByText("Only $5 today");
    s.push(sse("replace", { text: "Our team will confirm the price." }) + sse("done", { conversationId: ID }));
    s.end();
    await screen.findByRole("button", { name: "Send" });
    expect(screen.getByText("Our team will confirm the price.", { selector: "li" })).toBeTruthy();
    expect(screen.queryByText("Only $5 today")).toBeNull();
  });

  it("Stop ends the reply, keeps what was shown, and aborts the request", async () => {
    const s = controllableStream();
    render(<App />);
    send("Tell me about pricing");
    s.push(sse("meta", { conversationId: ID }) + sse("delta", { text: "Our plans start" }));
    await screen.findByText("Our plans start");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await screen.findByRole("button", { name: "Send" });
    expect(s.aborted()).toBe(true);
    expect(screen.getByText("Our plans start", { selector: "li" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("an error after some words keeps them and shows the friendly message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = controllableStream();
    render(<App />);
    send("Hello");
    s.push(sse("meta", { conversationId: ID }) + sse("delta", { text: "Sure, " }) + sse("error", { status: 504, detail: "x" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGES.timeout);
    expect(screen.getByText("Sure,", { selector: "li" })).toBeTruthy();
  });

  it("an error before any words puts the text back for a retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const s = controllableStream();
    render(<App />);
    send("Hello");
    s.push(sse("meta", { conversationId: ID }) + sse("error", { status: 502, detail: "x" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGES.unavailable);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hello");
  });
});
