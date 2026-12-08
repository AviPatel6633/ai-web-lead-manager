// The chat routes (D4–D6, 2.7). The browser sends only the new message; the history
// comes from the database, so a browser can't slip in a fake earlier turn.
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { estimateTokens, toHistory, type HistoryTurn } from "./history.js";
import {
  conversationExists,
  createConversation,
  listMessages,
  loadHistory,
  saveReply,
  saveVisitorMessage,
  type CallUsage,
} from "./repository.js";

export interface ChatDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
}

// What a visitor may type in one message (the page has the same limit).
export const MAX_MESSAGE_CHARS = 4000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

interface AiReply {
  reply: string;
  usage: CallUsage[];
  // From step 2.6: the new rolling summary, and how many of the turns we sent
  // (counted from the oldest) it now covers.
  summary?: { text: string; covers: number } | null;
}

function isUsage(u: unknown): u is CallUsage {
  const x = u as Record<string, unknown>;
  return (
    typeof x === "object" && x !== null &&
    typeof x.task === "string" && typeof x.model === "string" &&
    Number.isInteger(x.input_tokens) && Number.isInteger(x.output_tokens) &&
    typeof x.cost_usd === "number" && Number.isInteger(x.latency_ms)
  );
}

// The AI service's answer is checked before anything is saved from it.
export function parseAiReply(body: unknown): AiReply | null {
  const b = body as Record<string, unknown> | null;
  if (typeof b !== "object" || b === null) return null;
  if (typeof b.reply !== "string" || !Array.isArray(b.usage) || !b.usage.every(isUsage)) return null;
  const s = b.summary as Record<string, unknown> | null | undefined;
  if (s !== undefined && s !== null) {
    if (typeof s.text !== "string" || !Number.isInteger(s.covers) || (s.covers as number) < 1) return null;
  }
  return b as unknown as AiReply;
}

// Extra fields for an error answer: the conversation id, once there is one, so
// the page can retry in the same chat (D6).
function withId(body: object, conversationId: string | null): object {
  return conversationId ? { ...body, conversationId } : body;
}

export function chatRouter({ config, db, fetch: fetchFn }: ChatDeps): Router {
  const router = Router();

  router.post("/chat", async (req: Request, res: Response) => {
    const input = parseChatInput(req.body);
    if ("error" in input) {
      res.status(422).json({ detail: input.error });
      return;
    }

    // 1. Save the visitor's message first (D6), then load the history (D4).
    let conversationId = input.conversationId;
    let summary = "";
    let history: HistoryTurn[] = [];
    try {
      if (conversationId === null) {
        conversationId = await createConversation(db);
      } else if (!(await conversationExists(db, conversationId))) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      await saveVisitorMessage(db, conversationId, input.message);
      const saved = await loadHistory(db, conversationId);
      summary = saved.summary;
      history = toHistory(saved.messages);
    } catch (err) {
      console.error("Database error before calling the AI service:", err);
      res.status(503).json(withId({ detail: "Database unavailable" }, conversationId));
      return;
    }
    const id = conversationId as string; // set in the try block above

    // 2. Ask the AI service for the reply.
    let upstream: globalThis.Response;
    try {
      upstream = await fetchFn(`${config.aiServiceUrl}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          summary,
          messages: history.map(({ role, content, tokens }) => ({ role, content, tokens })),
        }),
        signal: AbortSignal.timeout(config.aiServiceTimeoutMs),
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") {
        console.error(`AI service timed out after ${config.aiServiceTimeoutMs} ms`);
        res.status(504).json(withId({ detail: "AI service timed out" }, id));
        return;
      }
      console.error("AI service unreachable:", err);
      res.status(502).json(withId({ detail: "AI service unavailable" }, id));
      return;
    }

    let body: unknown;
    try {
      body = await upstream.json();
    } catch {
      console.error(`AI service returned non-JSON (status ${upstream.status})`);
      res.status(502).json(withId({ detail: "AI service returned an invalid response" }, id));
      return;
    }
    if (!upstream.ok) {
      // The page shows visitors a friendly message, so the real reason is only logged here.
      if (upstream.status >= 500) console.error(`AI service returned ${upstream.status}:`, body);
      const errorBody = typeof body === "object" && body !== null ? body : { detail: body };
      res.status(upstream.status).json(withId(errorBody, id));
      return;
    }
    const ai = parseAiReply(body);
    if (!ai) {
      console.error("AI service returned an unexpected body:", body);
      res.status(502).json(withId({ detail: "AI service returned an invalid response" }, id));
      return;
    }

    // 3. Save the reply, its LLM calls and any new summary together.
    let summaryUpdate: { text: string; throughId: string } | null = null;
    if (ai.summary) {
      const covered = history[ai.summary.covers - 1];
      if (covered) summaryUpdate = { text: ai.summary.text, throughId: covered.lastId };
      else console.error(`AI summary covers ${ai.summary.covers} turns, but only ${history.length} were sent`);
    }
    const chatCall = ai.usage.find((u) => u.task === "chat");
    try {
      await withTransaction(db, (client) =>
        saveReply(client, {
          conversationId: id,
          reply: ai.reply,
          // G4: a reply's size is exact: the chat call's output tokens.
          replyTokens: chatCall?.output_tokens ?? estimateTokens(ai.reply),
          usage: ai.usage,
          summary: summaryUpdate,
        }),
      );
    } catch (err) {
      console.error("Database error saving the reply:", err);
      res.status(503).json(withId({ detail: "Database unavailable" }, id));
      return;
    }

    res.json({ conversationId: id, reply: ai.reply });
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
