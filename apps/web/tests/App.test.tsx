import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

// Answers each request by "METHOD url"; anything else fails the test.
type Answer = [status: number, body: unknown];
function routeFetch(routes: Record<string, Answer>) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`.replace("/api/chat/stream", "/api/chat");
    const answer = routes[key];
    if (!answer) throw new Error(`Unexpected request: ${key}`);
    return new Response(JSON.stringify(answer[1]), { status: answer[0] });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";

// The JSON body of the n-th request the page sent.
function sentBody(fetchFn: { mock: { calls: unknown[] } }, n = 0) {
  const [url, init] = fetchFn.mock.calls[n] as unknown as [string, RequestInit];
  expect(url).toBe("/api/chat/stream");
  return JSON.parse(init.body as string);
}

describe("App", () => {
  it("sends only the new message and shows the reply (D4)", async () => {
    const fetchFn = mockFetch(200, { conversationId: ID, reply: "Hi! What brings you here?" });
    render(<App />);

    send("Hello");

    expect(await screen.findByText("Hi! What brings you here?")).toBeTruthy();
    expect(screen.getByText("Hello", { selector: "li" })).toBeTruthy();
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

describe("saved chats (2.7)", () => {
  const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const GET = (id: string) => `GET /api/conversations/${id}/messages`;
  const saved = (id: string, turns: [role: string, content: string][]): Answer => [
    200,
    {
      conversationId: id,
      messages: turns.map(([role, content]) => ({ role, content, createdAt: "2026-12-08T10:00:00.000Z" })),
    },
  ];
  const storeChats = (...chats: { id: string; title: string }[]) =>
    localStorage.setItem(
      "leadManager.chats",
      JSON.stringify(chats.map((c) => ({ ...c, updatedAt: "2026-12-07T10:00:00.000Z" }))),
    );

  it("reopens the chat this browser was in after a refresh", async () => {
    localStorage.setItem("leadManager.currentChat", ID);
    routeFetch({ [GET(ID)]: saved(ID, [["user", "Hello"], ["assistant", "Hi! What brings you here?"]]) });
    render(<App />);

    expect(screen.getByText("Loading your chat…")).toBeTruthy();
    expect(await screen.findByText("Hi! What brings you here?")).toBeTruthy();
    expect(screen.getByText("Hello")).toBeTruthy();
  });

  it("keeps the next message in the reopened chat", async () => {
    localStorage.setItem("leadManager.currentChat", ID);
    const fetchFn = routeFetch({
      [GET(ID)]: saved(ID, [["user", "Hello"], ["assistant", "Hi!"]]),
      "POST /api/chat": [200, { conversationId: ID, reply: "Noted." }],
    });
    render(<App />);
    await screen.findByText("Hi!");

    send("Budget is 2 lakh");

    await screen.findByText("Noted.");
    expect(sentBody(fetchFn, 1)).toEqual({ conversationId: ID, message: "Budget is 2 lakh" });
  });

  it("forgets a stored chat that no longer exists and starts fresh", async () => {
    localStorage.setItem("leadManager.currentChat", ID);
    storeChats({ id: ID, title: "Hello" });
    const fetchFn = routeFetch({
      [GET(ID)]: [404, { detail: "Conversation not found" }],
      "POST /api/chat": [200, { conversationId: OTHER, reply: "Welcome back." }],
    });
    render(<App />);

    await vi.waitFor(() => expect(screen.queryByRole("navigation", { name: "Your chats" })).toBeNull());
    expect(localStorage.getItem("leadManager.currentChat")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    send("Hello again");
    await screen.findByText("Welcome back.");
    expect(sentBody(fetchFn, 1)).toEqual({ message: "Hello again" });
  });

  it("shows a friendly error when the chat can't be loaded, and keeps it for a refresh", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("leadManager.currentChat", ID);
    routeFetch({ [GET(ID)]: [503, { detail: "Database unavailable" }] });
    render(<App />);

    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGES.unavailable);
    expect(localStorage.getItem("leadManager.currentChat")).toBe(ID);
  });

  it("lists this browser's chats, newest first, and opens one when clicked", async () => {
    storeChats({ id: OTHER, title: "Pricing for 3 sites" });
    routeFetch({
      "POST /api/chat": [200, { conversationId: ID, reply: "Hi! What brings you here?" }],
      [GET(OTHER)]: saved(OTHER, [["user", "Pricing for 3 sites"], ["assistant", "Happy to help with pricing."]]),
    });
    render(<App />);

    send("Hello");
    await screen.findByText("Hi! What brings you here?");
    const list = screen.getByRole("navigation", { name: "Your chats" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Hello",
      "Pricing for 3 sites",
    ]);

    fireEvent.click(within(list).getByRole("button", { name: "Pricing for 3 sites" }));

    expect(await screen.findByText("Happy to help with pricing.")).toBeTruthy();
    expect(screen.queryByText("Hi! What brings you here?")).toBeNull();
    expect(localStorage.getItem("leadManager.currentChat")).toBe(OTHER);
  });

  it("starts a new conversation with the New chat button", async () => {
    const fetchFn = routeFetch({ "POST /api/chat": [200, { conversationId: ID, reply: "Noted." }] });
    render(<App />);
    send("Hello");
    await screen.findByText("Noted.");

    fireEvent.click(screen.getByRole("button", { name: "New chat" }));

    expect(screen.queryByText("Hello", { selector: "li" })).toBeNull();
    expect(localStorage.getItem("leadManager.currentChat")).toBeNull();
    send("A different question");
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    expect(sentBody(fetchFn, 1)).toEqual({ message: "A different question" });
  });

  it("forgets the chat when sending to it returns 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("leadManager.currentChat", ID);
    storeChats({ id: ID, title: "Hello" });
    routeFetch({
      [GET(ID)]: saved(ID, [["user", "Hello"], ["assistant", "Hi!"]]),
      "POST /api/chat": [404, { detail: "Conversation not found" }],
    });
    render(<App />);
    await screen.findByText("Hi!");

    send("Still there?");

    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGES.notFound);
    expect(screen.queryByText("Hi!")).toBeNull();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Still there?");
    expect(localStorage.getItem("leadManager.currentChat")).toBeNull();
    expect(JSON.parse(localStorage.getItem("leadManager.chats") ?? "null")).toEqual([]);
  });
});
