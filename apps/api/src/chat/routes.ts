// The chat routes (D4–D6, 2.7). The browser sends only the new message; the history
// comes from the database, so a browser can't slip in a fake earlier turn.
import { Router, type Request, type Response } from "express";
import { listMessages } from "./repository.js";
import { runChatTurn, type ChatServiceDeps } from "./service.js";

export { parseAiReply } from "./service.js";

// What a visitor may type in one message (the page has the same limit).
export const MAX_MESSAGE_CHARS = 4000;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ChatInput = { conversationId: string | null; message: string } | { error: string };

// Checks POST /api/chat's body: {conversationId?, message}. Any other field
// (an old-style `messages` history, say) is ignored on purpose (D4).
export function parseChatInput(body: unknown): ChatInput {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const id = b.conversationId ?? null;
  if (id !== null && (typeof id !== "string" || !UUID.test(id))) {
    return { error: "conversationId must be the id of an existing conversation" };
  }
  if (typeof b.message !== "string") return { error: "message must be a string" };
  const message = b.message.trim();
  if (!message) return { error: "message must not be empty" };
  if (message.length > MAX_MESSAGE_CHARS) {
    return { error: `message must be at most ${MAX_MESSAGE_CHARS} characters` };
  }
  return { conversationId: id, message };
}

export function chatRouter(deps: ChatServiceDeps): Router {
  const { db } = deps;
  const router = Router();

  router.post("/chat", async (req: Request, res: Response) => {
    const input = parseChatInput(req.body);
    if ("error" in input) {
      res.status(422).json({ detail: input.error });
      return;
    }
    const result = await runChatTurn(deps, { client: null, ...input });
    res.status(result.status).json(result.body);
  });

  // A saved chat, so the page can show it again after a refresh (2.7).
  // Until login exists (Phase 7) the random id is the only key (D2), and there
  // is deliberately no route that lists every conversation.
  router.get("/conversations/:id/messages", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    try {
      const messages = await listMessages(db, id);
      if (messages === null) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      res.json({ conversationId: id, messages });
    } catch (err) {
      console.error("Database error loading a conversation:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });

  return router;
}
