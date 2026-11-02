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

describe("App", () => {
  it("sends the history and shows the reply", async () => {
    const fetchFn = mockFetch(200, { reply: "Hi! What brings you here?" });
    render(<App />);

    send("Hello");

    expect(await screen.findByText("Hi! What brings you here?")).toBeTruthy();
    expect(screen.getByText("Hello")).toBeTruthy();
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/chat");
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [{ role: "user", content: "Hello" }],
    });
  });

  it.each([
    [504, MESSAGES.timeout],
    [502, MESSAGES.unavailable],
    [503, MESSAGES.unavailable],
    [500, MESSAGES.unavailable],
    [422, MESSAGES.rejected],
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
