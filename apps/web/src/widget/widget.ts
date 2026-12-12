// The embeddable chat widget. A client's website adds one line:
//   <script src="https://YOUR-AGENT-DOMAIN/widget.js" data-site-key="their-key" async></script>
// It draws a chat button and panel inside a Shadow DOM, so it looks the same on
// any website. Plain TypeScript, no React, so the file stays small.
import { WIDGET_MESSAGES, WidgetError, widgetApi, type WidgetConfig, type WidgetMessage } from "./api";
import { WIDGET_CSS } from "./styles";

const MAX_CHARS = 4000;
const CHAT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
  '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

export interface MountOptions {
  siteKey: string;
  apiBase: string;
  host?: HTMLElement;
  fetch?: typeof fetch;
  // Open the panel straight away (the admin page's preview).
  open?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

const storageKey = (siteKey: string) => `ailead:${siteKey}:conversation`;

function readStored(siteKey: string): string | null {
  try {
    return localStorage.getItem(storageKey(siteKey));
  } catch {
    return null;
  }
}

function store(siteKey: string, id: string | null) {
  try {
    if (id) localStorage.setItem(storageKey(siteKey), id);
    else localStorage.removeItem(storageKey(siteKey));
  } catch {
    // Private mode or blocked storage: the chat still works, it just won't resume.
  }
}

export async function mountWidget(opts: MountOptions): Promise<{ root: ShadowRoot; config: WidgetConfig } | null> {
  const api = widgetApi(opts.apiBase, opts.siteKey, opts.fetch);
  let config: WidgetConfig;
  try {
    config = await api.config();
  } catch (err) {
    console.warn("[AI Lead Agent] could not load the chat settings:", err);
    return null;
  }

  const host = opts.host ?? document.body.appendChild(el("div"));
  host.setAttribute("data-ai-lead-agent", opts.siteKey);
  const root = host.attachShadow({ mode: "open" });
  const style = el("style");
  style.textContent = WIDGET_CSS;
  root.appendChild(style);
  const wrap = el("div");
  wrap.style.setProperty("--brand", /^#[0-9a-f]{6}$/i.test(config.primaryColor) ? config.primaryColor : "#0f766e");
  root.appendChild(wrap);

  const launcher = el("button", "launcher");
  launcher.type = "button";
  launcher.innerHTML = CHAT_ICON;
  launcher.append(el("span", undefined, config.launcherText || "Chat with us"));
  launcher.setAttribute("aria-expanded", "false");

  const panel = el("div", "panel");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", `Chat with ${config.name}`);

  const header = el("header");
  const title = el("div", "title");
  title.append(el("div", "name", config.name), el("div", "sub", `${config.assistantName || "Assistant"} · AI assistant`));
  const close = el("button", undefined, "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close chat");
  header.append(title, close);
  panel.append(header);
  if (config.isDemo) panel.append(el("div", "demo", "Demo business: not a real company"));

  const log = el("div", "log");
  log.setAttribute("aria-live", "polite");
  const form = el("form");
  const input = el("textarea");
  input.rows = 1;
  input.maxLength = MAX_CHARS;
  input.placeholder = "Type your message…";
  input.setAttribute("aria-label", "Your message");
  const send = el("button", undefined, "Send");
  send.type = "submit";
  form.append(input, send);
  const privacy = el("div", "privacy", config.privacyNote);
  if (config.privacyUrl) {
    const link = el("a", undefined, "Privacy policy");
    link.href = config.privacyUrl;
    link.target = "_blank";
    link.rel = "noopener";
    privacy.append(" ", link);
  }
  panel.append(log, form, privacy, el("div", "powered", "AI Lead Agent"));
  wrap.append(panel, launcher);

  let conversationId = readStored(opts.siteKey);
  let busy = false;
  let loaded = false;

  function bubble(m: WidgetMessage | { role: "error"; content: string }) {
    const node = el("div", `msg ${m.role}`, m.content);
    log.append(node);
    log.scrollTop = log.scrollHeight;
    return node;
  }

  async function loadHistory() {
    if (loaded) return;
    loaded = true;
    if (config.greeting) bubble({ role: "assistant", content: config.greeting });
    if (!config.active) {
      bubble({ role: "error", content: WIDGET_MESSAGES.paused });
      return;
    }
    if (!conversationId) return;
    try {
      const saved = await api.messages(conversationId);
      if (saved === null) {
        conversationId = null;
        store(opts.siteKey, null);
      } else saved.forEach(bubble);
    } catch {
      // Not fatal: the visitor can still type; the server has the history.
    }
  }

  function setOpen(open: boolean) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    if (open) {
      void loadHistory();
      setTimeout(() => input.focus(), 0);
    }
  }

  launcher.addEventListener("click", () => setOpen(!!panel.hidden));
  close.addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setOpen(false);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    send.disabled = true;
    input.value = "";
    bubble({ role: "user", content: text });
    const typing = el("div", "msg assistant");
    typing.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    typing.setAttribute("aria-label", "Assistant is typing");
    log.append(typing);
    log.scrollTop = log.scrollHeight;
    try {
      const res = await api.send(conversationId, text);
      conversationId = res.conversationId;
      store(opts.siteKey, conversationId);
      typing.remove();
      bubble({ role: "assistant", content: res.reply });
    } catch (err) {
      typing.remove();
      if (err instanceof WidgetError && err.conversationId) {
        conversationId = err.conversationId;
        store(opts.siteKey, conversationId);
      }
      if (err instanceof WidgetError && err.status === 404) {
        conversationId = null;
        store(opts.siteKey, null);
      }
      bubble({ role: "error", content: err instanceof WidgetError ? err.message : WIDGET_MESSAGES.unknown });
      input.value = text;
    } finally {
      busy = false;
      send.disabled = false;
      input.focus();
    }
  });

  if (opts.open) setOpen(true);
  return { root, config };
}
