// A message as the page shows it.
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// POST /api/chat's answer (D4): the conversation to continue, and the reply.
export interface ChatReply {
  conversationId: string;
  reply: string;
}

// Longer than apps/api's AI_SERVICE_TIMEOUT_MS (65 s), so the API's 504 normally
// arrives first; this only fires if the API itself hangs.
const REQUEST_TIMEOUT_MS = 70_000;

export const MESSAGES = {
  unavailable: "Our assistant is unavailable right now. Please try again in a minute.",
  timeout: "The assistant took too long to answer. Please try again.",
  rejected: "That message couldn't be sent. Please shorten it and try again.",
  notFound: "That chat is no longer available. Send your message again to start a new one.",
  unknown: "Something went wrong. Please try again.",
} as const;

// `message` is safe to show visitors; `detail` is the technical reason, for the console.
// `conversationId` is set when the API had already saved the message in a
// conversation (D6), so a retry continues that chat instead of starting another.
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly detail: unknown,
    readonly conversationId: string | null = null,
    // Text already shown before a streamed reply failed; the API saved it.
    readonly partial: string = "",
  ) {
    super(message);
    this.name = "ChatError";
  }
}

function messageForStatus(status: number): string {
  if (status === 504) return MESSAGES.timeout;
  // 500 is what the Vite dev proxy returns when apps/api isn't running.
  if (status === 500 || status === 502 || status === 503) return MESSAGES.unavailable;
  if (status === 422) return MESSAGES.rejected;
  if (status === 404) return MESSAGES.notFound;
  return MESSAGES.unknown;
}

// Sends only the new message (D4): the API keeps the history in the database.
// No conversation id starts a new chat.
export async function sendChat(conversationId: string | null, message: string): Promise<ChatReply> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(conversationId ? { conversationId, message } : { message }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === "TimeoutError";
    throw new ChatError(timedOut ? MESSAGES.timeout : MESSAGES.unavailable, null, err);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const savedIn = typeof body?.conversationId === "string" ? body.conversationId : null;
    throw new ChatError(messageForStatus(res.status), res.status, body?.detail, savedIn);
  }
  if (typeof body?.reply !== "string" || typeof body?.conversationId !== "string") {
    throw new ChatError(MESSAGES.unknown, res.status, body);
  }
  return { conversationId: body.conversationId, reply: body.reply };
}

// The visitor pressed Stop (3.5). `partial` is what they saw; the API saved it.
export class StoppedError extends Error {
  constructor(
    readonly partial: string,
    readonly conversationId: string | null,
  ) {
    super("stopped");
    this.name = "StoppedError";
  }
}

export interface StreamOptions {
  onDelta: (text: string) => void;
  // A guardrail swapped the reply (6.10): show this text instead of what streamed.
  onReplace?: (text: string) => void;
  signal?: AbortSignal;
}

// Splits the response body into Server-Sent Events as they arrive (3.5).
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

// The streaming version of sendChat (3.5): the reply arrives word by word through
// `onDelta`, and `signal` stops it. Resolves with the full reply when done.
export async function streamChat(
  conversationId: string | null,
  message: string,
  { onDelta, onReplace, signal }: StreamOptions,
): Promise<ChatReply> {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let id: string | null = conversationId;
  let text = "";
  let res: Response;
  try {
    res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify(conversationId ? { conversationId, message } : { message }),
      signal: combined,
    });
  } catch (err) {
    if (signal?.aborted) throw new StoppedError("", id);
    const timedOut = err instanceof DOMException && err.name === "TimeoutError";
    throw new ChatError(timedOut ? MESSAGES.timeout : MESSAGES.unavailable, null, err);
  }

  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !type.includes("text/event-stream") || !res.body) {
    // An error before the stream started (or a server without streaming): plain JSON.
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const savedIn = typeof body?.conversationId === "string" ? body.conversationId : null;
      throw new ChatError(messageForStatus(res.status), res.status, body?.detail, savedIn);
    }
    if (typeof body?.reply !== "string" || typeof body?.conversationId !== "string") {
      throw new ChatError(MESSAGES.unknown, res.status, body);
    }
    onDelta(body.reply);
    return { conversationId: body.conversationId, reply: body.reply };
  }

  try {
    for await (const { event, data } of readEvents(res.body)) {
      if (event === "meta" && typeof data?.conversationId === "string") id = data.conversationId;
      else if (event === "delta" && typeof data?.text === "string") {
        text += data.text;
        onDelta(data.text);
      } else if (event === "replace" && typeof data?.text === "string") {
        text = data.text;
        onReplace?.(data.text);
      } else if (event === "done") return { conversationId: data?.conversationId ?? id ?? "", reply: text };
      else if (event === "error") {
        const status = typeof data?.status === "number" ? data.status : 502;
        throw new ChatError(messageForStatus(status), status, data?.detail, id, text);
      }
    }
  } catch (err) {
    if (signal?.aborted) throw new StoppedError(text, id);
    if (err instanceof ChatError) throw err;
    const timedOut = timeout.aborted;
    throw new ChatError(timedOut ? MESSAGES.timeout : MESSAGES.unavailable, null, err, id, text);
  }
  if (signal?.aborted) throw new StoppedError(text, id);
  throw new ChatError(MESSAGES.unavailable, null, "stream ended early", id, text);
}

// Loads a saved chat (2.7). Returns null when the chat no longer exists
// (deleted, or the database was reset), so the page can forget it.
export async function loadConversation(conversationId: string): Promise<ChatMessage[] | null> {
  let res: Response;
  try {
    res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new ChatError(MESSAGES.unavailable, null, err);
  }
  if (res.status === 404) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ChatError(messageForStatus(res.status), res.status, body?.detail);
  if (!Array.isArray(body?.messages)) throw new ChatError(MESSAGES.unknown, res.status, body);
  return body.messages.map((m: { role: ChatMessage["role"]; content: string }) => ({
    role: m.role,
    content: m.content,
  }));
}
