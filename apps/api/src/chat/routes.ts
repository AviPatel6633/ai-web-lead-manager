// The chat routes (D4–D6, 2.7). The browser sends only the new message; the history
// comes from the database, so a browser can't slip in a fake earlier turn.
import { traceHeaders, annotate, tracedRoute } from "../telemetry/tracing.js";
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { estimateTokens, toHistory, type HistoryTurn } from "./history.js";
import { formatSse, readSse } from "./sse.js";
import { attachmentHandler } from "./attachments.js";
import { cacheableQuestion, findAnswer, saveAnswer, type CacheKey } from "./answerCache.js";
import { safetyFlags, type SafetyFlag } from "./safety.js";
import { hasKnowledge } from "../knowledge/repository.js";
import { hybridSearch } from "../knowledge/search.js";
import { DEFAULT_ORG_ID } from "../orgs/constants.js";
import { featureOn } from "../orgs/features.js";
import { businessProfile, getOrg, limitReached, type OrgRow } from "../orgs/repository.js";
import { assignVariant } from "../analytics/abtest.js";
import type { Website } from "../websites/repository.js";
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

type ChatInput = { conversationId: string | null; message: string; pageUrl: string | null } | { error: string };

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
  const page = typeof b.pageUrl === "string" ? URL.parse(b.pageUrl) : null;
  const pageUrl = page && ["http:", "https:"].includes(page.protocol) ? page.href.slice(0, 500) : null;
  return { conversationId: id, message, pageUrl };
}

// The widget's website (Phase 6), set by the public router; none on the internal page.
function websiteOf(res: Response): Website | null {
  return (res.locals.website as Website | undefined) ?? null;
}

interface AiReply {
  reply: string;
  usage: CallUsage[];
  // From step 2.6: the new rolling summary, and how many of the turns we sent
  // (counted from the oldest) it now covers.
  summary?: { text: string; covers: number } | null;
  // Knowledge chunk ids the reply cites (5.9).
  citations?: string[];
  // Guardrail flags the AI service raised for this turn (Phase 6).
  safety?: SafetyFlag[];
}


function isUsage(u: unknown): u is CallUsage {
  const x = u as Record<string, unknown>;
  return (
    typeof x === "object" && x !== null &&
    typeof x.task === "string" && typeof x.model === "string" &&
    Number.isInteger(x.input_tokens) && Number.isInteger(x.output_tokens) &&
    typeof x.cost_usd === "number" && Number.isInteger(x.latency_ms) &&
    (x.provider === undefined || ["anthropic", "openai", "ollama", "voyage", "fake"].includes(x.provider as string)) &&
    (x.time_to_first_token_ms === undefined || x.time_to_first_token_ms === null ||
      Number.isInteger(x.time_to_first_token_ms)) &&
    // 10.1: older AI services leave the cache counts out.
    (x.cache_write_tokens === undefined || Number.isInteger(x.cache_write_tokens)) &&
    (x.cache_read_tokens === undefined || Number.isInteger(x.cache_read_tokens))
  );
}

// The first streamed event (Phase 3, S4): enough to cost a reply that was stopped early.
interface StreamStartInfo {
  provider: string;
  model: string;
  input_tokens: number | null;
  price_input_per_mtok: number | null;
  price_output_per_mtok: number | null;
}

// The LLM call for a reply that ended early (Stop pressed, or an error after
// some tokens): input tokens from `start`, output tokens estimated (G4).
export function partialUsage(start: StreamStartInfo | null, text: string, startedAt: number): CallUsage | null {
  if (!start) return null;
  const inputTokens = start.input_tokens ?? 0;
  const outputTokens = estimateTokens(text);
  const cost =
    ((start.price_input_per_mtok ?? 0) * inputTokens + (start.price_output_per_mtok ?? 0) * outputTokens) /
    1_000_000;
  return {
    task: "chat",
    provider: start.provider,
    model: start.model,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: cost,
    latency_ms: Math.round(performance.now() - startedAt),
  };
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

interface KnowledgeChunk {
  id: string;
  title: string;
  heading: string | null;
  content: string;
}

interface Turn {
  conversationId: string;
  summary: string;
  history: HistoryTurn[];
  // Phase 5: chunks found for this message ("always" mode) and what finding them cost.
  context: KnowledgeChunk[];
  searchUsage: CallUsage[];
  searchScope: string | null;
  websiteId: string | null;
  orgId: string;
  // 7.5: the business profile the bot answers with.
  business: ReturnType<typeof businessProfile>;
  knowledgeOn: boolean;
  // 8.7: the chat prompt version this conversation uses (an A/B test may pick it).
  promptVersion: string | null;
  // 10.2: the chat's first question when it may use the FAQ answer cache, and
  // its embedding (from the knowledge search, or made for the cache).
  faqQuestion: string | null;
  queryVector: number[] | null;
  // 10.3: when the visitor's message arrived (performance.now()), and when the
  // first piece of the reply went out.
  arrivedAt: number;
  firstTokenAt: number | null;
  fromCache: boolean;
}

type TurnResult = Turn | { status: number; body: object };

// Step 1 of every chat turn: save the visitor's message first (D6), then load
// the history (D4). Shared by /chat and /chat/stream.
async function beginTurn(
  deps: ChatDeps & { arrivedAt?: number },
  input: { conversationId: string | null; message: string; pageUrl: string | null },
  website: Website | null,
): Promise<TurnResult> {
  const { db } = deps;
  const websiteId = website?.id ?? null;
  let conversationId = input.conversationId;
  try {
    // 7.6: a paused organization, or one past its monthly limits, gets the
    // widget's "paused" message with its contact details instead of a reply.
    const org = await getOrg(db, website?.org_id ?? DEFAULT_ORG_ID);
    if (!org) return { status: 404, body: { detail: "Organization not found" } };
    const limit = await limitReached(db, org, conversationId === null);
    if (limit) {
      const fallbackContact = website?.settings.fallbackContact || org.settings?.fallbackContact || "";
      return { status: 403, body: withId({ ...limit, fallbackContact }, conversationId) };
    }
    if (conversationId === null) {
      conversationId = await createConversation(db, websiteId, input.pageUrl);
    } else if (!(await conversationExists(db, conversationId, websiteId))) {
      return { status: 404, body: { detail: "Conversation not found" } };
    }
    const promptVersion = await experimentPrompt(db, org, conversationId, input.conversationId === null);
    annotate({ "conversation.id": conversationId, "org.id": org.id, "website.id": websiteId, "prompt.version": promptVersion });
    await saveVisitorMessage(db, conversationId, input.message);
    const saved = await loadHistory(db, conversationId);
    const turn: Turn = {
      conversationId,
      summary: saved.summary,
      history: toHistory(saved.messages),
      context: [],
      searchUsage: [],
      searchScope: null,
      websiteId,
      orgId: org.id,
      business: businessProfile(org, website),
      knowledgeOn: featureOn(org.features, "knowledge"),
      promptVersion,
      faqQuestion:
        featureOn(org.features, "answerCache") && !saved.summary && saved.messages.length === 1 &&
        cacheableQuestion(input.message) ? input.message : null,
      queryVector: null,
      arrivedAt: deps.arrivedAt ?? performance.now(),
      firstTokenAt: null,
      fromCache: false,
    };
    await addKnowledge(deps, turn, input.message);
    return turn;
  } catch (err) {
    console.error("Database error before calling the AI service:", err);
    return { status: 503, body: withId({ detail: "Database unavailable" }, conversationId) };
  }
}

// 8.7: a new conversation joins the organization's running A/B test (if the
// feature is on), with a variant that stays the same for every later turn.
async function experimentPrompt(db: Pool, org: OrgRow, conversationId: string, isNew: boolean): Promise<string | null> {
  if (isNew) {
    if (!featureOn(org.features, "abTests")) return null;
    const exp = await db.query<{ id: string; variant_a: string; variant_b: string; split: string }>(
      "select id, variant_a, variant_b, split from experiments where org_id = $1 and status = 'running'",
      [org.id],
    );
    const e = exp.rows[0];
    if (!e) return null;
    const variant = assignVariant(conversationId, Number(e.split));
    await db.query("update conversations set experiment_id = $2, variant = $3 where id = $1", [conversationId, e.id, variant]);
    return variant === "B" ? e.variant_b : e.variant_a;
  }
  const r = await db.query<{ version: string | null }>(
    `select case c.variant when 'B' then e.variant_b when 'A' then e.variant_a end as version
     from conversations c join experiments e on e.id = c.experiment_id where c.id = $1`,
    [conversationId],
  );
  return r.rows[0]?.version ?? null;
}

// Phase 5: find the business's documents for this message. A failed search never
// blocks the chat: the reply just comes without excerpts.
async function addKnowledge(deps: ChatDeps, turn: Turn, message: string): Promise<void> {
  try {
    if (!turn.knowledgeOn || !(await hasKnowledge(deps.db, turn.orgId))) return;
    if (deps.config.knowledgeMode === "tool") {
      turn.searchScope = turn.orgId; // 7.4: the tool searches this organization only
      return;
    }
    const found = await hybridSearch(deps, turn.orgId, message, 5);
    turn.context = found.chunks.map(({ id, title, heading, content }) => ({ id, title, heading, content }));
    turn.searchUsage = found.usage;
    turn.queryVector = found.vector ?? null;
  } catch (err) {
    console.error("Knowledge search failed, answering without it:", err);
  }
}

function cacheKey(turn: Turn): CacheKey {
  return { orgId: turn.orgId, websiteId: turn.websiteId, promptVersion: turn.promptVersion };
}

// 10.2: the earlier answer to this first question, if there is one. Any failure
// just means no cached answer: the chat goes on to the AI service.
async function cachedAnswer(deps: ChatDeps, turn: Turn): Promise<AiReply | null> {
  if (!turn.faqQuestion) return null;
  try {
    if (!turn.queryVector) {
      const res = await deps.fetch(`${deps.config.aiServiceUrl}/embed`, {
        method: "POST",
        headers: { "content-type": "application/json", ...traceHeaders() },
        body: JSON.stringify({ texts: [turn.faqQuestion], input_type: "query" }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const embedded = (await res.json()) as { vectors?: number[][]; usage?: CallUsage[] };
        turn.queryVector = embedded.vectors?.[0] ?? null;
        turn.searchUsage.push(...(embedded.usage ?? []).filter(isUsage));
      }
    }
    const hit = await findAnswer(
      deps.db, cacheKey(turn), turn.faqQuestion, turn.queryVector, deps.config.answerCacheMinSimilarity ?? 0.92,
    );
    annotate({ "answer_cache.hit": Boolean(hit), "answer_cache.match": hit ? String(hit.match) : "none" });
    return hit ? { reply: hit.reply, usage: [], citations: hit.citations } : null;
  } catch (err) {
    console.error("FAQ answer cache lookup failed, asking the AI service:", err);
    return null;
  }
}

// 10.2: keep a first answer for the next chat that opens with the same question,
// unless the guardrails flagged anything in this turn.
async function rememberAnswer(deps: ChatDeps, turn: Turn, ai: AiReply): Promise<void> {
  if (!turn.faqQuestion || safetyFlags(ai.safety).length > 0 || !ai.reply.trim()) return;
  try {
    await saveAnswer(
      deps.db, cacheKey(turn), turn.faqQuestion, turn.queryVector, ai.reply,
      Array.isArray(ai.citations) ? ai.citations.filter((c) => typeof c === "string") : [],
      deps.config.answerCacheDays ?? 7,
    );
  } catch (err) {
    console.error("Could not save an answer to the FAQ cache:", err);
  }
}

function aiRequestBody(turn: Turn): string {
  return JSON.stringify({
    summary: turn.summary,
    messages: turn.history.map(({ role, content, tokens }) => ({ role, content, tokens })),
    context: turn.context,
    search_scope: turn.searchScope,
    business: turn.business,
    prompt_version: turn.promptVersion,
  });
}

// Step 3: the reply, its LLM calls and any new summary, saved together.
async function saveTurn(db: Pool, turn: Turn, ai: AiReply): Promise<void> {
  let summaryUpdate: { text: string; throughId: string } | null = null;
  if (ai.summary) {
    const covered = turn.history[ai.summary.covers - 1];
    if (covered) summaryUpdate = { text: ai.summary.text, throughId: covered.lastId };
    else console.error(`AI summary covers ${ai.summary.covers} turns, but only ${turn.history.length} were sent`);
  }
  const chatCall = ai.usage.find((u) => u.task === "chat");
  await withTransaction(db, async (client) => {
    await saveReply(client, {
      conversationId: turn.conversationId,
      reply: ai.reply,
      // G4: a reply's size is exact: the chat call's output tokens.
      replyTokens: chatCall?.output_tokens ?? estimateTokens(ai.reply),
      usage: [...turn.searchUsage, ...ai.usage],
      summary: summaryUpdate,
      citations: Array.isArray(ai.citations) ? ai.citations.filter((c) => typeof c === "string") : [],
      timing: {
        firstTokenMs: turn.firstTokenAt === null ? null : Math.round(turn.firstTokenAt - turn.arrivedAt),
        responseMs: Math.round(performance.now() - turn.arrivedAt),
        fromCache: turn.fromCache,
      },
    });
    // Phase 6: what the guardrails caught, for the safety report and the dashboard.
    for (const flag of safetyFlags(ai.safety)) {
      await client.query(
        "insert into safety_events (conversation_id, website_id, kind, detail) values ($1, $2, $3, $4)",
        [turn.conversationId, turn.websiteId, flag.kind, JSON.stringify(flag.detail ?? {})],
      );
    }
  });
}

export function chatRouter({ config, db, fetch: fetchFn }: ChatDeps): Router {
  const router = Router();

  router.post("/chat", tracedRoute("chat turn"), async (req: Request, res: Response) => {
    const arrivedAt = performance.now();
    const input = parseChatInput(req.body);
    if ("error" in input) {
      res.status(422).json({ detail: input.error });
      return;
    }

    // 1. Save the visitor's message first (D6), then load the history (D4).
    const turn = await beginTurn({ config, db, fetch: fetchFn, arrivedAt }, input, websiteOf(res));
    if ("status" in turn) {
      res.status(turn.status).json(turn.body);
      return;
    }
    const id = turn.conversationId;

    // 10.2: a repeated first question gets its earlier answer, with no LLM call.
    const cached = await cachedAnswer({ config, db, fetch: fetchFn }, turn);
    if (cached) {
      turn.fromCache = true;
      turn.firstTokenAt = performance.now();
      try {
        await saveTurn(db, turn, cached);
      } catch (err) {
        console.error("Database error saving the reply:", err);
        res.status(503).json(withId({ detail: "Database unavailable" }, id));
        return;
      }
      res.json({ conversationId: id, reply: cached.reply });
      return;
    }

    // 2. Ask the AI service for the reply.
    let upstream: globalThis.Response;
    try {
      upstream = await fetchFn(`${config.aiServiceUrl}/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", ...traceHeaders() },
        body: aiRequestBody(turn),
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
      // A 4xx from the AI service means apps/api sent something it rejects: a bug
      // worth seeing in the log too (10.4 found one under load).
      console.error(`AI service returned ${upstream.status}:`, JSON.stringify(body).slice(0, 4000));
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
    try {
      await saveTurn(db, turn, ai);
    } catch (err) {
      console.error("Database error saving the reply:", err);
      res.status(503).json(withId({ detail: "Database unavailable" }, id));
      return;
    }
    await rememberAnswer({ config, db, fetch: fetchFn }, turn, ai);

    res.json({ conversationId: id, reply: ai.reply });
  });

  // The streaming chat turn (3.4, design S1-S5): the same steps as /chat, but the
  // reply is forwarded to the browser chunk by chunk as Server-Sent Events.
  router.post("/chat/stream", tracedRoute("chat turn (streamed)"), async (req: Request, res: Response) => {
    const arrivedAt = performance.now();
    const input = parseChatInput(req.body);
    if ("error" in input) {
      res.status(422).json({ detail: input.error });
      return;
    }
    const turn = await beginTurn({ config, db, fetch: fetchFn, arrivedAt }, input, websiteOf(res));
    if ("status" in turn) {
      res.status(turn.status).json(turn.body);
      return;
    }
    const id = turn.conversationId;

    // From here on the answer is an event stream; errors become `error` events.
    res.status(200);
    res.setHeader("content-type", "text/event-stream; charset=utf-8");
    res.setHeader("cache-control", "no-cache, no-transform");
    res.setHeader("x-accel-buffering", "no"); // nginx and similar proxies: don't buffer
    res.flushHeaders();
    const send = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(formatSse(event, data));
    };
    send("meta", { conversationId: id });

    const cached = await cachedAnswer({ config, db, fetch: fetchFn }, turn);
    if (cached) {
      turn.fromCache = true;
      turn.firstTokenAt = performance.now();
      try {
        await saveTurn(db, turn, cached);
        send("delta", { text: cached.reply });
        send("done", { conversationId: id });
      } catch (err) {
        console.error("Database error saving the reply:", err);
        send("error", { status: 503, detail: "Database unavailable", conversationId: id });
      }
      res.end();
      return;
    }

    // Stop pressed (or the tab closed): abort the AI service call, which closes
    // the provider stream so no more tokens are billed (S4).
    const upstreamAbort = new AbortController();
    let finished = false;
    res.on("close", () => {
      if (!finished) upstreamAbort.abort(new DOMException("client closed", "AbortError"));
    });
    const timeout = setTimeout(
      () => upstreamAbort.abort(new DOMException("timed out", "TimeoutError")),
      config.aiServiceTimeoutMs,
    );

    const startedAt = performance.now();
    let start: StreamStartInfo | null = null;
    let text = "";

    const savePartial = async (why: string) => {
      if (!text) return;
      const usage = partialUsage(start, text, startedAt);
      try {
        await saveTurn(db, turn, { reply: text, usage: usage ? [usage] : [] });
      } catch (err) {
        console.error(`Database error saving a partial reply (${why}):`, err);
      }
    };
    const fail = (status: number, detail: string) => {
      send("error", { status, detail, conversationId: id });
    };

    try {
      const upstream = await fetchFn(`${config.aiServiceUrl}/chat/stream`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream", ...traceHeaders() },
        body: aiRequestBody(turn),
        signal: upstreamAbort.signal,
      });
      if (!upstream.ok || !upstream.body) {
        let detail = "AI service unavailable";
        let raw: unknown = null;
        try {
          raw = await upstream.json();
          const body = raw as { detail?: unknown };
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {
          // not JSON: keep the generic detail
        }
        console.error(`AI service stream returned ${upstream.status}:`, JSON.stringify(raw ?? detail).slice(0, 4000));
        fail(upstream.status >= 400 ? upstream.status : 502, detail);
        return;
      }

      for await (const ev of readSse(upstream.body)) {
        const data = ev.data as Record<string, unknown>;
        if (ev.event === "start") {
          start = data as unknown as StreamStartInfo;
        } else if (ev.event === "delta" && typeof data?.text === "string") {
          text += data.text;
          turn.firstTokenAt ??= performance.now();
          send("delta", { text: data.text });
        } else if (ev.event === "replace" && typeof data?.text === "string") {
          // Phase 6: an output check swapped the reply (an invented price, say).
          // The browser replaces what it showed; a Stop now keeps the safe text.
          text = data.text;
          send("replace", { text: data.text });
        } else if (ev.event === "done") {
          const ai = parseAiReply(data);
          if (!ai) {
            console.error("AI service stream ended with an unexpected body:", data);
            await savePartial("bad done event");
            fail(502, "AI service returned an invalid response");
            return;
          }
          try {
            await saveTurn(db, turn, ai);
          } catch (err) {
            console.error("Database error saving the reply:", err);
            fail(503, "Database unavailable");
            return;
          }
          finished = true;
          send("done", { conversationId: id });
          await rememberAnswer({ config, db, fetch: fetchFn }, turn, ai);
          return;
        } else if (ev.event === "error") {
          const status = Number.isInteger(data?.status) ? (data.status as number) : 502;
          await savePartial("error after tokens");
          fail(status, typeof data?.detail === "string" ? data.detail : "LLM request failed");
          return;
        }
      }
      // The stream ended without done or error.
      await savePartial("stream cut off");
      fail(502, "AI service stream ended early");
    } catch (err) {
      const reason = upstreamAbort.signal.reason as DOMException | undefined;
      if (reason?.name === "TimeoutError") {
        console.error(`AI service stream timed out after ${config.aiServiceTimeoutMs} ms`);
        await savePartial("timeout");
        fail(504, "AI service timed out");
      } else if (reason?.name === "AbortError") {
        // The visitor pressed Stop: keep what they saw, so the chat stays consistent.
        await savePartial("stopped by the visitor");
      } else {
        console.error("AI service stream failed:", err);
        await savePartial("connection lost");
        fail(502, "AI service unavailable");
      }
    } finally {
      finished = true;
      clearTimeout(timeout);
      if (!res.writableEnded) res.end();
    }
  });

  // A saved chat, so the page can show it again after a refresh (2.7).
  // 6.11: a picture or PDF from the visitor, read into the conversation.
  router.post("/attachments", ...attachmentHandler({ config, db, fetch: fetchFn }));

  // Until login exists (Phase 7) the random id is the only key (D2), and there
  // is deliberately no route that lists every conversation.

  router.get("/conversations/:id/messages", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    try {
      const messages = await listMessages(db, id, websiteOf(res)?.id ?? null);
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
