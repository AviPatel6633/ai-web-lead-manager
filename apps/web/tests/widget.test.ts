// The embeddable widget, mounted in jsdom with a fake API.
import { afterEach, describe, expect, it, vi } from "vitest";
import { WIDGET_MESSAGES } from "../src/widget/api";
import { mountWidget } from "../src/widget/widget";

const ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
const CONFIG = {
  name: "Acme Plumbing", isDemo: true, active: true, assistantName: "Pip", greeting: "Hi there!",
  primaryColor: "#123456", launcherText: "Ask us", privacyNote: "Answered by AI.", privacyUrl: "https://acme.example/privacy",
};

type Answer = [number, unknown];
function fakeFetch(routes: Record<string, Answer | Answer[]>) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url}`;
    const r = routes[key];
    if (!r) throw new Error(`Unexpected request: ${key}`);
    const answer = (Array.isArray(r[0]) ? (r as Answer[]).shift() : r) as Answer;
    return new Response(JSON.stringify(answer[1]), { status: answer[0] });
  });
}

const BASE = "https://agent.example/api/widget/acme";

async function mount(routes: Record<string, Answer | Answer[]>) {
  const fetchFn = fakeFetch({ [`GET ${BASE}/config`]: [200, CONFIG], ...routes });
  const host = document.body.appendChild(document.createElement("div"));
  const mounted = await mountWidget({ siteKey: "acme", apiBase: "https://agent.example", host, fetch: fetchFn as never });
  return { root: mounted!.root, fetchFn };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

async function type(root: ShadowRoot, text: string) {
  const input = root.querySelector("textarea")!;
  input.value = text;
  root.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
  for (let i = 0; i < 5; i++) await flush();
}

const texts = (root: ShadowRoot) => [...root.querySelectorAll(".msg")].map((m) => m.textContent);

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

describe("widget", () => {
  it("shows the launcher with the client's text and colour, and a demo label", async () => {
    const { root } = await mount({});
    expect(root.querySelector(".launcher")!.textContent).toBe("Ask us");
    expect((root.querySelector(".launcher")!.parentElement as HTMLElement).style.getPropertyValue("--brand")).toBe("#123456");
    expect(root.querySelector(".demo")!.textContent).toContain("Demo");
    expect(root.querySelector(".privacy a")!.getAttribute("href")).toBe("https://acme.example/privacy");
  });

  it("opens with the greeting, sends a message and remembers the conversation", async () => {
    const { root, fetchFn } = await mount({ [`POST ${BASE}/chat`]: [200, { conversationId: ID, reply: "How can I help?" }] });
    (root.querySelector(".launcher") as HTMLButtonElement).click();
    await flush();
    await type(root, "My sink leaks");
    expect(texts(root)).toEqual(["Hi there!", "My sink leaks", "How can I help?"]);
    expect(localStorage.getItem("ailead:acme:conversation")).toBe(ID);
    const body = JSON.parse(fetchFn.mock.calls.find((c) => c[1]?.method === "POST")![1]!.body as string);
    expect(body).toMatchObject({ conversationId: null, message: "My sink leaks" });
  });

  it("reopens a saved conversation", async () => {
    localStorage.setItem("ailead:acme:conversation", ID);
    const { root } = await mount({
      [`GET ${BASE}/conversations/${ID}/messages`]: [200, { messages: [
        { role: "user", content: "Earlier question", createdAt: "" },
        { role: "assistant", content: "Earlier answer", createdAt: "" },
      ] }],
    });
    (root.querySelector(".launcher") as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await flush();
    expect(texts(root)).toEqual(["Hi there!", "Earlier question", "Earlier answer"]);
  });

  it("shows the paused message with the fallback contact when the budget is spent", async () => {
    const { root } = await mount({
      [`POST ${BASE}/chat`]: [429, { code: "budget", fallbackContact: "Call 0123" }],
    });
    (root.querySelector(".launcher") as HTMLButtonElement).click();
    await type(root, "hello");
    expect(texts(root).at(-1)).toBe(`${WIDGET_MESSAGES.paused} Call 0123`);
    // The text goes back in the box so the visitor can try again.
    expect(root.querySelector("textarea")!.value).toBe("hello");
  });

  it("asks a fast visitor to slow down", async () => {
    const { root } = await mount({ [`POST ${BASE}/chat`]: [429, { code: "rate_limited" }] });
    await type(root, "hello");
    expect(texts(root).at(-1)).toBe(WIDGET_MESSAGES.busy);
  });

  it("does nothing on the page if the site key is unknown", async () => {
    const fetchFn = fakeFetch({ [`GET ${BASE}/config`]: [404, { detail: "Unknown site key" }] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await mountWidget({ siteKey: "acme", apiBase: "https://agent.example", fetch: fetchFn as never });
    expect(result).toBeNull();
    expect(document.querySelector("[data-ai-lead-agent]")).toBeNull();
    warn.mockRestore();
  });
});
