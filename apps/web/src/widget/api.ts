// The widget's calls to /api/public/:siteKey/... on the lead manager's server (6.3).

export interface WidgetConfig {
  name: string;
  isDemo: boolean;
  active: boolean;
  assistantName: string;
  greeting: string;
  quickReplies?: string[];
  primaryColor: string;
  launcherText: string;
  privacyNote: string;
  privacyUrl: string;
}

export interface WidgetMessage {
  role: "user" | "assistant";
  content: string;
}

export class WidgetError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly conversationId: string | null = null,
    // Words already shown before a streamed reply failed; the server saved them.
    readonly partial = "",
  ) {
    super(message);
  }
}

export const WIDGET_MESSAGES = {
  unavailable: "Sorry, I can't answer right now. Please try again in a minute.",
  busy: "You're sending messages quickly. Please wait a moment and try again.",
  paused: "Our chat assistant is taking a break.",
  tooLong: "That message is too long. Please shorten it.",
  unknown: "Something went wrong. Please try again.",
  fileType: "Please attach a picture (PNG, JPEG, WebP or GIF) or a PDF.",
  fileSize: "That file is too big. Please attach one under 5 MB.",
  fileUnread: "Sorry, I couldn't read that file. Please try another, or describe it in a message.",
} as const;

export const ATTACHMENT_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf"];
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

// A saved attachment message is "[Attached file: name]" plus what the file says;
// the visitor's own bubble only needs the name.
export function shownContent(m: WidgetMessage): string {
  const match = m.role === "user" ? /^\[Attached file: (.+?)\]\n/.exec(m.content) : null;
  return match ? `Attached: ${match[1]}` : m.content;
}

async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function errorText(status: number, body: Record<string, unknown>): string {
  if (body.code === "offline" || body.code === "budget") {
    const contact = typeof body.fallbackContact === "string" && body.fallbackContact ? ` ${body.fallbackContact}` : "";
    return WIDGET_MESSAGES.paused + contact;
  }
  if (status === 429) return WIDGET_MESSAGES.busy;
  if (status === 422) return WIDGET_MESSAGES.tooLong;
  if (status >= 500) return WIDGET_MESSAGES.unavailable;
  return WIDGET_MESSAGES.unknown;
}

async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: any }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (data) yield { event, data: JSON.parse(data) };
    }
  }
}

export function widgetApi(base: string, siteKey: string, fetchFn: typeof fetch = fetch) {
  const root = `${base}/api/public/${encodeURIComponent(siteKey)}`;
  return {
    async config(): Promise<WidgetConfig> {
      const res = await fetchFn(`${root}/config`);
      if (!res.ok) throw new WidgetError(`config failed (${res.status})`, res.status);
      return (await res.json()) as WidgetConfig;
    },
    async messages(conversationId: string): Promise<WidgetMessage[] | null> {
      const res = await fetchFn(`${root}/conversations/${encodeURIComponent(conversationId)}/messages`);
      if (res.status === 404) return null;
      if (!res.ok) throw new WidgetError("load failed", res.status);
      const body = (await res.json()) as { messages: WidgetMessage[] };
      return body.messages.map((m) => ({ role: m.role, content: shownContent(m) }));
    },
    // 6.11: a picture or PDF of what the visitor needs, read into the conversation.
    async attach(conversationId: string | null, file: File): Promise<{ conversationId: string }> {
      if (!ATTACHMENT_TYPES.includes(file.type)) throw new WidgetError(WIDGET_MESSAGES.fileType, 415, conversationId);
      if (file.size > MAX_ATTACHMENT_BYTES) throw new WidgetError(WIDGET_MESSAGES.fileSize, 413, conversationId);
      let res: Response;
      try {
        res = await fetchFn(`${root}/attachments`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ conversationId, filename: file.name, media_type: file.type, content_base64: await toBase64(file) }),
          signal: AbortSignal.timeout(70_000),
        });
      } catch {
        throw new WidgetError(WIDGET_MESSAGES.unavailable, null, conversationId);
      }
      const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const id = typeof body.conversationId === "string" ? body.conversationId : conversationId;
      if (!res.ok) {
        const text = res.status === 415 ? WIDGET_MESSAGES.fileType : res.status === 413 ? WIDGET_MESSAGES.fileSize
          : res.status === 422 ? WIDGET_MESSAGES.fileUnread : errorText(res.status, body);
        throw new WidgetError(text, res.status, id);
      }
      return { conversationId: String(body.conversationId) };
    },
    // The reply streams in through onDelta (Phase 3 + 6); resolves with the full text.
    async send(
      conversationId: string | null,
      message: string,
      onDelta: (text: string) => void = () => {},
    ): Promise<{ conversationId: string; reply: string }> {
      let res: Response;
      try {
        res = await fetchFn(`${root}/chat/stream`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({ conversationId, message, pageUrl: location.href }),
          signal: AbortSignal.timeout(70_000),
        });
      } catch {
        throw new WidgetError(WIDGET_MESSAGES.unavailable, null);
      }
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !type.includes("text/event-stream") || !res.body) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok) {
          const id = typeof body.conversationId === "string" ? body.conversationId : null;
          throw new WidgetError(errorText(res.status, body), res.status, id);
        }
        const reply = String(body.reply ?? "");
        onDelta(reply);
        return { conversationId: String(body.conversationId), reply };
      }
      let id = conversationId;
      let text = "";
      try {
        for await (const { event, data } of readEvents(res.body)) {
          if (event === "meta") id = data.conversationId;
          else if (event === "delta") {
            text += data.text;
            onDelta(data.text);
          } else if (event === "replace") {
            // A guardrail swapped the reply (6.10): show the safe text instead.
            text = String(data.text ?? "");
          } else if (event === "done") return { conversationId: data.conversationId ?? id, reply: text };
          else if (event === "error") throw new WidgetError(errorText(data.status ?? 502, data), data.status ?? 502, id, text);
        }
      } catch (err) {
        if (err instanceof WidgetError) throw err;
        throw new WidgetError(WIDGET_MESSAGES.unavailable, null, id, text);
      }
      throw new WidgetError(WIDGET_MESSAGES.unavailable, null, id, text);
    },
  };
}
