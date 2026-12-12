// One chat turn, shared by the dev chat page (/api/chat) and the widget
// (/api/widget/:siteKey/chat): save the visitor's message, call the AI service,
// save the reply and its cost, then hand the conversation to the lead worker.
import type { Client } from "../clients/repository.js";
import { monthSpend } from "../clients/repository.js";
import { aiProfile } from "../clients/settings.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { estimateTokens, toHistory, type HistoryTurn } from "./history.js";
import {
  conversationExists,
  createConversation,
  loadHistory,
  saveReply,
  saveVisitorMessage,
  type CallUsage,
} from "./repository.js";

export interface ChatServiceDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
  // Called after a reply is saved (lead extraction). Never awaited by the visitor.
  afterReply?: (conversationId: string) => void;
}

export interface ChatTurn {
  client: Client | null;
  conversationId: string | null;
  message: string;
  pageUrl?: string | null;
}

export interface ChatResult {
  status: number;
  body: Record<string, unknown>;
}

interface AiReply {
  reply: string;
  usage: CallUsage[];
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

export function isUsageList(u: unknown): u is CallUsage[] {
  return Array.isArray(u) && u.every(isUsage);
}

// The AI service's answer is checked before anything is saved from it.
export function parseAiReply(body: unknown): AiReply | null {
  const b = body as Record<string, unknown> | null;
  if (typeof b !== "object" || b === null) return null;
  if (typeof b.reply !== "string" || !isUsageList(b.usage)) return null;
  const s = b.summary as Record<string, unknown> | null | undefined;
  if (s !== undefined && s !== null) {
    if (typeof s.text !== "string" || !Number.isInteger(s.covers) || (s.covers as number) < 1) return null;
  }
  return b as unknown as AiReply;
}

// Extra fields for an error answer: the conversation id, once there is one, so
// the page can retry in the same chat (D6).
function withId(body: Record<string, unknown>, conversationId: string | null): Record<string, unknown> {
  return conversationId ? { ...body, conversationId } : body;
}

export async function runChatTurn(deps: ChatServiceDeps, turn: ChatTurn): Promise<ChatResult> {
  const { config, db, fetch: fetchFn } = deps;
  const clientId = turn.client?.id ?? null;

  // 0. A paused client (inactive or over its monthly AI budget) calls no LLM.
  if (turn.client) {
    if (!turn.client.active) {
      return { status: 503, body: { detail: "Chat is offline", code: "offline" } };
    }
    try {
      if ((await monthSpend(db, turn.client.id)) >= turn.client.monthlyBudgetUsd) {
        console.warn(`Client ${turn.client.siteKey} reached its monthly AI budget; chat paused`);
        return { status: 429, body: { detail: "Monthly chat budget reached", code: "budget" } };
      }
    } catch (err) {
      console.error("Database error checking the budget:", err);
      return { status: 503, body: { detail: "Database unavailable" } };
    }
  }

  // 1. Save the visitor's message first (D6), then load the history (D4).
  let conversationId = turn.conversationId;
  let summary = "";
  let history: HistoryTurn[] = [];
  try {
    if (conversationId === null) {
      conversationId = await createConversation(db, clientId, turn.pageUrl ?? null);
    } else if (!(await conversationExists(db, conversationId, clientId))) {
      return { status: 404, body: { detail: "Conversation not found" } };
    }
    await saveVisitorMessage(db, conversationId, turn.message);
    const saved = await loadHistory(db, conversationId);
    summary = saved.summary;
    history = toHistory(saved.messages);
  } catch (err) {
    console.error("Database error before calling the AI service:", err);
    return { status: 503, body: withId({ detail: "Database unavailable" }, conversationId) };
  }
  const id = conversationId as string;

  // 2. Ask the AI service for the reply.
  let upstream: globalThis.Response;
  try {
    upstream = await fetchFn(`${config.aiServiceUrl}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        summary,
        messages: history.map(({ role, content, tokens }) => ({ role, content, tokens })),
        ...(turn.client ? { client: aiProfile(turn.client.name, turn.client.settings) } : {}),
      }),
      signal: AbortSignal.timeout(config.aiServiceTimeoutMs),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") {
      console.error(`AI service timed out after ${config.aiServiceTimeoutMs} ms`);
      return { status: 504, body: withId({ detail: "AI service timed out" }, id) };
    }
    console.error("AI service unreachable:", err);
    return { status: 502, body: withId({ detail: "AI service unavailable" }, id) };
  }

  let body: unknown;
  try {
    body = await upstream.json();
  } catch {
    console.error(`AI service returned non-JSON (status ${upstream.status})`);
    return { status: 502, body: withId({ detail: "AI service returned an invalid response" }, id) };
  }
  if (!upstream.ok) {
    // Visitors see a friendly message, so the real reason is only logged here.
    if (upstream.status >= 500) console.error(`AI service returned ${upstream.status}:`, body);
    const errorBody = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : { detail: body };
    return { status: upstream.status, body: withId(errorBody, id) };
  }
  const ai = parseAiReply(body);
  if (!ai) {
    console.error("AI service returned an unexpected body:", body);
    return { status: 502, body: withId({ detail: "AI service returned an invalid response" }, id) };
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
    return { status: 503, body: withId({ detail: "Database unavailable" }, id) };
  }

  deps.afterReply?.(id);
  return { status: 200, body: { conversationId: id, reply: ai.reply } };
}
