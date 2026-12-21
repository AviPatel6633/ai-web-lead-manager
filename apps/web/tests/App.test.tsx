import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { App, SLOW_AFTER_MS } from "../src/App";
import { MESSAGES } from "../src/api";

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

function send(text: string) {
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";

// The JSON body of the n-th request the page sent.
function sentBody(fetchFn: { mock: { calls: unknown[] } }, n = 0) {
  const [url, init] = fetchFn.mock.calls[n] as unknown as [string, RequestInit];
  expect(url).toBe("/api/chat");
  return JSON.parse(init.body as string);
}

describe("App", () => {
  it("sends only the new message and shows the reply (D4)", async () => {
    const fetchFn = mockFetch(200, { conversationId: ID, reply: "Hi! What brings you here?" });
    render(<App />);

    send("Hello");

    expect(await screen.findByText("Hi! What brings you here?")).toBeTruthy();
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(sentBody(fetchFn)).toEqual({ message: "Hello" });
  });

  it("continues the same conversation with the next message", async () => {
    const fetchFn = mockFetch(200, { conversationId: ID, reply: "Noted." });
    render(<App />);

    send("Hello");
    await screen.findByText("Noted.");
    send("Budget is 2 lakh");
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));

    expect(sentBody(fetchFn, 1)).toEqual({ conversationId: ID, message: "Budget is 2 lakh" });
  });

  it("retries in the chat where the API already saved the message (D6)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchFn = mockFetch(503, { detail: "LLM is not configured", conversationId: ID });
    render(<App />);

    send("My email is asha@example.com");
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));

    expect(sentBody(fetchFn, 1)).toEqual({ conversationId: ID, message: "My email is asha@example.com" });
  });

  it.each([
    [504, MESSAGES.timeout],
    [502, MESSAGES.unavailable],
    [503, MESSAGES.unavailable],
    [500, MESSAGES.unavailable],
    [422, MESSAGES.rejected],
    [404, MESSAGES.notFound],
    [418, MESSAGES.unknown],
  ])("shows a friendly error for status %i and keeps the text", async (status, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockFetch(status, { detail: "AI service timed out" });
    render(<App />);

    send("Hello");

    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hello");
    expect(screen.queryByText("Hello", { selector: "li" })).toBeNull();
  });

  it("shows the unavailable message when the API can't be reached", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    render(<App />);

    send("Hello");

    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGES.unavailable);
    expect(consoleError).toHaveBeenCalledWith("Chat request failed:", expect.any(TypeError));
  });

  it("says it's still thinking when the reply is slow", () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))); // never answers
    render(<App />);

    send("Hello");
    expect(screen.getByText("Thinking…")).toBeTruthy();

    act(() => vi.advanceTimersByTime(SLOW_AFTER_MS));
    expect(screen.getByText(/Still thinking/)).toBeTruthy();
  });
});
