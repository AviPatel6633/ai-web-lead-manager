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
