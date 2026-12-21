// The embeddable widget, mounted in jsdom with a fake API.
import { afterEach, describe, expect, it, vi } from "vitest";
import { shownContent, WIDGET_MESSAGES } from "../src/widget/api";
import { mountWidget } from "../src/widget/widget";

const ID = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
const CONFIG = {
  name: "Acme Plumbing", isDemo: true, active: true, assistantName: "Pip", greeting: "Hi there!",
  primaryColor: "#123456", launcherText: "Ask us", quickReplies: ["Prices?", "Opening hours"], privacyNote: "Answered by AI.", privacyUrl: "https://acme.example/privacy",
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

const BASE = "https://agent.example/api/public/acme";

async function mount(routes: Record<string, Answer | Answer[]>, config: object = CONFIG) {
  const fetchFn = fakeFetch({ [`GET ${BASE}/config`]: [200, config], ...routes });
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

const open = async (root: ShadowRoot) => {
  (root.querySelector(".launcher") as HTMLButtonElement).click();
  for (let i = 0; i < 5; i++) await flush();
};
const chips = (root: ShadowRoot) => [...root.querySelectorAll(".chip")].map((c) => c.textContent);

const texts = (root: ShadowRoot) => [...root.querySelectorAll(".msg")].map((m) => m.textContent);

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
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
    const { root, fetchFn } = await mount({ [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply: "How can I help?" }] });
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
      [`POST ${BASE}/chat/stream`]: [429, { code: "budget", fallbackContact: "Call 0123" }],
    });
    (root.querySelector(".launcher") as HTMLButtonElement).click();
    await type(root, "hello");
    expect(texts(root).at(-1)).toBe(`${WIDGET_MESSAGES.paused} Call 0123`);
    // The text goes back in the box so the visitor can try again.
    expect(root.querySelector("textarea")!.value).toBe("hello");
  });

  it("asks a fast visitor to slow down", async () => {
    const { root } = await mount({ [`POST ${BASE}/chat/stream`]: [429, { code: "rate_limited" }] });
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

  it("offers quick replies that send themselves, then go away", async () => {
    const { root, fetchFn } = await mount({ [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply: "From $80." }] });
    await open(root);
    expect(chips(root)).toEqual(["Prices?", "Opening hours"]);
    (root.querySelector(".chip") as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await flush();
    expect(texts(root)).toEqual(["Hi there!", "Prices?", "From $80."]);
    expect(chips(root)).toEqual([]);
    const body = JSON.parse(fetchFn.mock.calls.find((c) => c[1]?.method === "POST")![1]!.body as string);
    expect(body.message).toBe("Prices?");
  });

  it("shows no quick replies when an earlier conversation is reopened", async () => {
    localStorage.setItem("ailead:acme:conversation", ID);
    const { root } = await mount({
      [`GET ${BASE}/conversations/${ID}/messages`]: [200, { messages: [{ role: "user", content: "Hi", createdAt: "" }] }],
    });
    await open(root);
    expect(chips(root)).toEqual([]);
  });

  it("formats replies with lists, bold and links, without running HTML", async () => {
    const reply = "Our prices:\n- **Check-up** $50\n- Clean $40\n\nBook at https://acme.example/book or call +1 555 123 4567. <img src=x onerror=alert(1)>";
    const { root } = await mount({ [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply }] });
    await open(root);
    await type(root, "prices");
    const msg = [...root.querySelectorAll(".msg.assistant")].at(-1)!;
    expect([...msg.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["Check-up $50", "Clean $40"]);
    expect(msg.querySelector("strong")!.textContent).toBe("Check-up");
    const links = [...msg.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://acme.example/book", "tel:+15551234567"]);
    expect(links[0].getAttribute("rel")).toContain("noopener");
    expect(msg.querySelector("img")).toBeNull();
    expect(msg.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("shows visitor text as typed, without formatting", async () => {
    const { root } = await mount({ [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply: "ok" }] });
    await type(root, "**not bold** <b>x</b>");
    const msg = root.querySelector(".msg.user")!;
    expect(msg.textContent).toBe("**not bold** <b>x</b>");
    expect(msg.children).toHaveLength(0);
  });

  it("starts a new chat from the header and forgets the old one", async () => {
    const { root } = await mount({ [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply: "How can I help?" }] });
    await open(root);
    await type(root, "My sink leaks");
    expect(localStorage.getItem("ailead:acme:conversation")).toBe(ID);
    (root.querySelector('[aria-label="Start a new chat"]') as HTMLButtonElement).click();
    for (let i = 0; i < 5; i++) await flush();
    expect(texts(root)).toEqual(["Hi there!"]);
    expect(chips(root)).toEqual(["Prices?", "Opening hours"]);
    expect(localStorage.getItem("ailead:acme:conversation")).toBeNull();
  });

  it("picks dark text on a light brand colour", async () => {
    const { root } = await mount({}, { ...CONFIG, primaryColor: "#fde047" });
    expect((root.querySelector(".wrap") as HTMLElement).style.getPropertyValue("--on-brand")).toBe("#0f172a");
  });

  it("peeks the greeting out once, until the visitor opens or dismisses it", async () => {
    vi.useFakeTimers();
    const { root } = await mount({});
    const teaser = root.querySelector(".teaser") as HTMLElement;
    expect(teaser.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(teaser.hidden).toBe(false);
    expect(teaser.textContent).toContain("Hi there!");
    (root.querySelector('.teaser [aria-label="Dismiss"]') as HTMLButtonElement).click();
    expect(teaser.hidden).toBe(true);
    expect(sessionStorage.getItem("ailead:acme:teased")).toBe("1");
  });
});

describe("widget streaming (6.3)", () => {
  it("shows the reply growing as it streams, then formats it", async () => {
    const enc = new TextEncoder();
    const sse = (e: string, d: unknown) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(sse("meta", { conversationId: ID }) + sse("delta", { text: "Cleaning is " })));
        c.enqueue(enc.encode(sse("delta", { text: "**Rs 1,500**." }) + sse("done", { conversationId: ID })));
        c.close();
      },
    });
    const fetchFn = vi.fn(async (url: string) => {
      if (url.endsWith("/config")) return new Response(JSON.stringify(CONFIG), { status: 200 });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    });
    const host = document.body.appendChild(document.createElement("div"));
    const { root } = (await mountWidget({ siteKey: "acme", apiBase: "https://agent.example", host, fetch: fetchFn as never }))!;
    await open(root);
    await type(root, "Price?");
    for (let i = 0; i < 10; i++) await flush();
    expect(texts(root)).toContain("Cleaning is Rs 1,500.");
    expect(root.querySelector(".msg.assistant strong")?.textContent).toBe("Rs 1,500");
    expect(localStorage.getItem("ailead:acme:conversation")).toBe(ID);
  });

  it("attaches a picture, then asks the assistant about it (6.11)", async () => {
    const { root, fetchFn } = await mount({
      [`POST ${BASE}/attachments`]: [201, { conversationId: ID, attachmentId: "a1", filename: "sign.png", text: "3 signs" }],
      [`POST ${BASE}/chat/stream`]: [200, { conversationId: ID, reply: "Thanks! Three signs, noted." }],
    });
    await open(root);
    const input = root.querySelector('input[type="file"]') as HTMLInputElement;
    const picture = new File([new Uint8Array([137, 80, 78, 71])], "sign.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [picture], configurable: true });
    input.dispatchEvent(new Event("change"));
    for (let i = 0; i < 15; i++) await flush();
    expect(texts(root)).toEqual(expect.arrayContaining(["Attached: sign.png", "I attached sign.png.", "Thanks! Three signs, noted."]));
    const sent = JSON.parse(String((fetchFn.mock.calls.find((c) => String(c[0]).endsWith("/attachments"))![1] as RequestInit).body));
    expect(sent).toMatchObject({ conversationId: null, filename: "sign.png", media_type: "image/png", content_base64: "iVBORw==" });
    expect(localStorage.getItem("ailead:acme:conversation")).toBe(ID);
  });

  it("refuses other file types without a request", async () => {
    const { root, fetchFn } = await mount({});
    await open(root);
    const input = root.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["x"], "notes.docx", { type: "application/msword" })], configurable: true });
    input.dispatchEvent(new Event("change"));
    for (let i = 0; i < 5; i++) await flush();
    expect(texts(root)).toContain(WIDGET_MESSAGES.fileType);
    expect(fetchFn.mock.calls.some((c) => String(c[0]).endsWith("/attachments"))).toBe(false);
  });

  it("shows only the file name for a saved attachment message", () => {
    expect(shownContent({ role: "user", content: "[Attached file: brief.pdf]\nBudget Rs 1 lakh" })).toBe("Attached: brief.pdf");
    expect(shownContent({ role: "assistant", content: "[Attached file: x]\ny" })).toContain("[Attached file");
  });
});
