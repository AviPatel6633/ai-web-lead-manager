import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { App } from "../src/App";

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

  it("shows the error and keeps the text when the request fails", async () => {
    mockFetch(504, { detail: "AI service timed out" });
    render(<App />);

    send("Hello");

    expect((await screen.findByRole("alert")).textContent).toBe("AI service timed out");
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Hello");
    expect(screen.queryByText("Hello", { selector: "li" })).toBeNull();
  });
});
