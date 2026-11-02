// Same shape as ChatMessage in services/ai/app/schemas.py.
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

// Sends the full history; the AI service is stateless and needs every turn.
export async function sendChat(messages: ChatMessage[]): Promise<string> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // FastAPI 422 puts a list in `detail`; 502/503/504 put a string there.
    const detail = typeof body?.detail === "string" ? body.detail : `Request failed (${res.status})`;
    throw new Error(detail);
  }
  if (typeof body?.reply !== "string") {
    throw new Error("Unexpected response from the server");
  }
  return body.reply;
}
