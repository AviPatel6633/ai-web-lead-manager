// Same shape as ChatMessage in services/ai/app/schemas.py.
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// Longer than apps/api's AI_SERVICE_TIMEOUT_MS (65 s), so the API's 504 normally
// arrives first; this only fires if the API itself hangs.
const REQUEST_TIMEOUT_MS = 70_000;

export const MESSAGES = {
  unavailable: "Our assistant is unavailable right now. Please try again in a minute.",
  timeout: "The assistant took too long to answer. Please try again.",
  rejected: "That message couldn't be sent. Please shorten it and try again.",
  unknown: "Something went wrong. Please try again.",
} as const;

// `message` is safe to show visitors; `detail` is the technical reason, for the console.
export class ChatError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly detail: unknown,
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
  return MESSAGES.unknown;
}

// Sends the full history; the AI service is stateless and needs every turn.
export async function sendChat(messages: ChatMessage[]): Promise<string> {
  let res: Response;
  try {
    res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err instanceof DOMException && err.name === "TimeoutError";
    throw new ChatError(timedOut ? MESSAGES.timeout : MESSAGES.unavailable, null, err);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ChatError(messageForStatus(res.status), res.status, body?.detail);
  }
  if (typeof body?.reply !== "string") {
    throw new ChatError(MESSAGES.unknown, res.status, body);
  }
  return body.reply;
}
