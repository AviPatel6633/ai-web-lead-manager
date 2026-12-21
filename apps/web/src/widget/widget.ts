// The embeddable chat widget. A client's website adds one line:
//   <script src="https://YOUR-AGENT-DOMAIN/widget.js" data-site-key="their-key" async></script>
// It draws a chat button and panel inside a Shadow DOM, so it looks the same on
// any website. Plain TypeScript, no React, so the file stays small.
import { ATTACHMENT_TYPES, WIDGET_MESSAGES, WidgetError, widgetApi, type WidgetConfig, type WidgetMessage } from "./api";
import { renderRich } from "./format";
import { WIDGET_CSS } from "./styles";

// Only ASCII in this file (non-ASCII as \u escapes): widget.js runs on sites
// that may not declare UTF-8, where raw characters would show up garbled.
const MAX_CHARS = 4000;
// The greeting peeks out above the launcher this long after the page loads.
const TEASER_DELAY_MS = 6000;

const svg = (body: string, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ` +
  `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  chat: svg('<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.6-.8L3 21l1.9-5.4A8.4 8.4 0 1 1 21 11.5z"/>', "i-chat"),
  closeLauncher: svg('<path d="M6 9l6 6 6-6"/>', "i-close"),
  minimize: svg('<path d="M6 9l6 6 6-6"/>'),
  restart: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  send: svg('<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>'),
  attach: svg('<path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6L15 7"/>'),
  x: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
};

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

function iconButton(cls: string, icon: string, label: string) {
  const b = el("button", cls);
  b.type = "button";
  b.innerHTML = icon;
  b.setAttribute("aria-label", label);
  b.title = label;
  return b;
}

// Black or white text, whichever is easier to read on the client's colour.
function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#0f172a" : "#ffffff";
}

const initial = (name: string) => (name.trim()[0] ?? "A").toUpperCase();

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

// Once the visitor has opened or dismissed the chat, don't tease them again this visit.
function teaserSeen(siteKey: string, set = false): boolean {
  try {
    const key = `ailead:${siteKey}:teased`;
    if (set) sessionStorage.setItem(key, "1");
    return sessionStorage.getItem(key) === "1";
  } catch {
    return true;
  }
}

export async function mountWidget(opts: MountOptions): Promise<{ root: ShadowRoot; config: WidgetConfig } | null> {
  const api = widgetApi(opts.apiBase, opts.siteKey, opts.fetch);
  let config: WidgetConfig;
  try {
    config = await api.config();
  } catch (err) {
    console.warn("[AI Web Lead Manager] could not load the chat settings:", err);
    return null;
  }

  const brand = /^#[0-9a-f]{6}$/i.test(config.primaryColor) ? config.primaryColor : "#0f766e";
  const assistant = config.assistantName || "Assistant";
  const quickReplies = (config.quickReplies ?? []).filter(Boolean).slice(0, 4);

  const host = opts.host ?? document.body.appendChild(el("div"));
  host.setAttribute("data-ai-lead-manager", opts.siteKey);
  const root = host.attachShadow({ mode: "open" });
  const style = el("style");
  style.textContent = WIDGET_CSS;
  root.appendChild(style);
  const wrap = el("div", "wrap");
  wrap.style.setProperty("--brand", brand);
  wrap.style.setProperty("--on-brand", onColor(brand));
  root.appendChild(wrap);

  // Launcher: icon + text; when open it shrinks to a round "minimise" button.
  const launcher = el("button", "launcher");
  launcher.type = "button";
  const icons = el("span", "icons");
  icons.innerHTML = ICONS.chat + ICONS.closeLauncher;
  launcher.append(icons, el("span", "label", config.launcherText || "Chat with us"));
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-haspopup", "dialog");

  // Teaser bubble with the greeting.
  const teaser = el("div", "teaser");
  teaser.hidden = true;
  const teaserOpen = el("button", "text");
  teaserOpen.type = "button";
  teaserOpen.append(el("span", "who", `${assistant} \u00b7 ${config.name}`), config.greeting);
  const teaserClose = iconButton("x", ICONS.x, "Dismiss");
  teaser.append(teaserOpen, teaserClose);

  const panel = el("div", "panel");
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", `Chat with ${config.name}`);

  const header = el("header", "head");
  const avatar = el("div", "avatar", initial(assistant));
  avatar.setAttribute("aria-hidden", "true");
  if (config.active) avatar.append(el("span", "dot"));
  const title = el("div", "title");
  title.append(
    el("div", "name", assistant),
    el("div", "sub", `${config.active ? "Online now" : "Away"} \u00b7 ${config.name}`),
  );
  const restart = iconButton("icon-btn", ICONS.restart, "Start a new chat");
  const close = iconButton("icon-btn", ICONS.minimize, "Close chat");
  header.append(avatar, title, restart, close);
  panel.append(header);
  if (config.isDemo) panel.append(el("div", "demo", "Demo business: not a real company"));

  const log = el("div", "log");
  log.setAttribute("role", "log");
  log.setAttribute("aria-live", "polite");

  const form = el("form", "composer");
  const field = el("div", "field");
  const input = el("textarea");
  input.rows = 1;
  input.maxLength = MAX_CHARS;
  input.placeholder = config.active ? `Message ${assistant}\u2026` : "Chat is paused";
  input.setAttribute("aria-label", "Your message");
  input.setAttribute("enterkeyhint", "send");
  const send = iconButton("send", ICONS.send, "Send");
  send.type = "submit";
  send.disabled = true;
  // 6.11: a picture or PDF of what the visitor needs.
  const attach = iconButton("attach", ICONS.attach, "Attach a picture or PDF");
  const file = el("input");
  file.type = "file";
  file.accept = ATTACHMENT_TYPES.join(",");
  file.hidden = true;
  attach.disabled = !config.active;
  field.append(attach, file, input, send);
  const count = el("div", "count");
  count.hidden = true;
  form.append(field, count);

  const foot = el("div", "foot");
  const privacy = el("div", "privacy", config.privacyNote);
  if (config.privacyUrl) {
    const link = el("a", undefined, "Privacy policy");
    link.href = config.privacyUrl;
    link.target = "_blank";
    link.rel = "noopener";
    privacy.append(" ", link);
  }
  const powered = el("div", "powered", "Powered by ");
  powered.append(el("b", undefined, "AI Web Lead Manager"));
  foot.append(privacy, powered);
  panel.append(log, form, foot);
  wrap.append(panel, teaser, launcher);

  let conversationId = readStored(opts.siteKey);
  let busy = false;
  let loaded = false;
  let chips: HTMLElement | null = null;

  const scrollDown = () => {
    log.scrollTop = log.scrollHeight;
  };

  // One message row. Consecutive assistant messages share one avatar.
  function bubble(m: WidgetMessage | { role: "error"; content: string }, rich = m.role === "assistant") {
    const prev = log.lastElementChild;
    const row = el("div", `row ${m.role}`);
    if (prev?.classList.contains("row") && prev.classList.contains(m.role)) row.classList.add("follow");
    if (m.role === "assistant") {
      const a = el("div", "avatar", initial(assistant));
      a.setAttribute("aria-hidden", "true");
      row.append(a);
    }
    const node = el("div", `msg ${m.role}`);
    if (rich) node.append(renderRich(m.content));
    else node.textContent = m.content;
    if (m.role === "error") node.setAttribute("role", "alert");
    row.append(node);
    log.append(row);
    scrollDown();
    return row;
  }

  function showChips() {
    if (!quickReplies.length || !config.active) return;
    chips = el("div", "chips");
    for (const text of quickReplies) {
      const chip = el("button", "chip", text);
      chip.type = "button";
      chip.addEventListener("click", () => {
        input.value = text;
        form.requestSubmit();
      });
      chips.append(chip);
    }
    log.append(chips);
    scrollDown();
  }

  async function loadHistory() {
    if (loaded) return;
    loaded = true;
    log.append(el("div", "intro", `${assistant} is an AI assistant for ${config.name}`));
    if (config.greeting) bubble({ role: "assistant", content: config.greeting });
    if (!config.active) {
      bubble({ role: "error", content: WIDGET_MESSAGES.paused });
      return;
    }
    if (conversationId) {
      try {
        const saved = await api.messages(conversationId);
        if (saved === null) {
          conversationId = null;
          store(opts.siteKey, null);
        } else saved.forEach((m) => bubble(m));
      } catch {
        // Not fatal: the visitor can still type; the server has the history.
      }
    }
    if (!conversationId && !log.querySelector(".row.user")) showChips();
  }

  function hideTeaser() {
    teaser.hidden = true;
    launcher.classList.remove("unread");
    teaserSeen(opts.siteKey, true);
  }

  function setOpen(open: boolean) {
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", String(open));
    launcher.setAttribute("aria-label", open ? "Close chat" : config.launcherText || "Chat with us");
    if (open) {
      hideTeaser();
      void loadHistory();
      setTimeout(() => {
        scrollDown();
        input.focus();
      }, 0);
    }
  }

  function updateInput() {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
    send.disabled = busy || !input.value.trim();
    const left = MAX_CHARS - input.value.length;
    count.hidden = left > 300;
    count.textContent = `${left} characters left`;
  }

  launcher.addEventListener("click", () => setOpen(!!panel.hidden));
  close.addEventListener("click", () => {
    setOpen(false);
    launcher.focus();
  });
  teaserOpen.addEventListener("click", () => setOpen(true));
  teaserClose.addEventListener("click", hideTeaser);
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setOpen(false);
      launcher.focus();
    }
  });
  input.addEventListener("input", updateInput);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  restart.addEventListener("click", () => {
    if (busy) return;
    conversationId = null;
    store(opts.siteKey, null);
    log.replaceChildren();
    loaded = false;
    void loadHistory();
    input.focus();
  });

  attach.addEventListener("click", () => {
    if (!busy) file.click();
  });
  file.addEventListener("change", async () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (!chosen || busy) return;
    busy = true;
    restart.disabled = true;
    attach.disabled = true;
    updateInput();
    chips?.remove();
    chips = null;
    bubble({ role: "user", content: `Attached: ${chosen.name}` });
    let attached = false;
    try {
      const res = await api.attach(conversationId, chosen);
      conversationId = res.conversationId;
      store(opts.siteKey, conversationId);
      attached = true;
    } catch (err) {
      if (err instanceof WidgetError && err.conversationId) {
        conversationId = err.conversationId;
        store(opts.siteKey, conversationId);
      }
      bubble({ role: "error", content: err instanceof WidgetError ? err.message : WIDGET_MESSAGES.unknown });
    } finally {
      busy = false;
      restart.disabled = false;
      attach.disabled = false;
      updateInput();
    }
    // The assistant answers the file like a message (it is in the history now).
    if (attached) {
      input.value = `I attached ${chosen.name}.`;
      form.requestSubmit();
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    busy = true;
    restart.disabled = true;
    input.value = "";
    updateInput();
    chips?.remove();
    chips = null;
    bubble({ role: "user", content: text });
    const typing = el("div", "row assistant");
    const typingAvatar = el("div", "avatar", initial(assistant));
    typingAvatar.setAttribute("aria-hidden", "true");
    const dots = el("div", "msg assistant");
    dots.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    dots.setAttribute("aria-label", `${assistant} is typing`);
    typing.append(typingAvatar, dots);
    log.append(typing);
    scrollDown();
    // The reply streams into a bubble as it arrives (plain text), and is
    // formatted (lists, links) once complete.
    let live: HTMLElement | null = null;
    let shown = "";
    const onDelta = (piece: string) => {
      shown += piece;
      if (!live) {
        typing.remove();
        live = bubble({ role: "assistant", content: "" }, false).querySelector(".msg");
      }
      live!.textContent = shown;
      scrollDown();
    };
    const finish = (reply: string) => {
      typing.remove();
      if (live) live.closest(".row")!.remove();
      if (reply) bubble({ role: "assistant", content: reply });
    };
    try {
      const res = await api.send(conversationId, text, onDelta);
      conversationId = res.conversationId;
      store(opts.siteKey, conversationId);
      finish(res.reply);
      if (panel.hidden) launcher.classList.add("unread");
    } catch (err) {
      finish(err instanceof WidgetError ? err.partial : "");
      if (err instanceof WidgetError && err.conversationId) {
        conversationId = err.conversationId;
        store(opts.siteKey, conversationId);
      }
      if (err instanceof WidgetError && err.status === 404) {
        conversationId = null;
        store(opts.siteKey, null);
      }
      bubble({ role: "error", content: err instanceof WidgetError ? err.message : WIDGET_MESSAGES.unknown });
      // Nothing was answered: give the text back for a retry.
      if (!(err instanceof WidgetError && err.partial)) input.value = text;
    } finally {
      busy = false;
      restart.disabled = false;
      updateInput();
      if (!panel.hidden) input.focus();
    }
  });

  if (opts.open) setOpen(true);
  else if (config.active && config.greeting && !teaserSeen(opts.siteKey)) {
    setTimeout(() => {
      if (!panel.hidden || teaserSeen(opts.siteKey)) return;
      teaser.hidden = false;
      launcher.classList.add("unread");
    }, TEASER_DELAY_MS);
  }
  return { root, config };
}
