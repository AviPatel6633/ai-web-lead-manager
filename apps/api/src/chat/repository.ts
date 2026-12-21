// Every SQL query the chat feature runs (D1, D4, D6). Routes call these; nothing
// else in the API writes to conversations, messages or llm_calls.
//
// Values always travel as parameters ($1, $2...), never pasted into the SQL text,
// so a message like "'; drop table messages; --" is just text (SQL injection).
import { currentTraceId } from "../telemetry/tracing.js";
import type { Pool, PoolClient } from "../db/pool.js";
import { estimateTokens, type SavedMessage } from "./history.js";

// A query can run on the pool (its own short transaction) or on one client
// inside withTransaction.
type Db = Pool | PoolClient;

// websiteId: the widget's website (Phase 6), or null for the internal chat page.
export async function createConversation(db: Db, websiteId: string | null = null, pageUrl: string | null = null): Promise<string> {
  const res = await db.query<{ id: string }>(
    "insert into conversations (website_id, page_url) values ($1, $2) returning id",
    [websiteId, pageUrl],
  );
  return res.rows[0]!.id;
}

// A conversation is only found through the website it belongs to: a site key
// can't open another website's chats, and the internal page only its own.
export async function conversationExists(db: Db, id: string, websiteId: string | null = null): Promise<boolean> {
  const res = await db.query(
    "select 1 from conversations where id = $1 and website_id is not distinct from $2",
    [id, websiteId],
  );
  return res.rowCount === 1;
}

// D6: the visitor's message is saved before the AI service is called.
// If the newest message in the chat is this same text from the visitor, the call
// for it failed and the visitor pressed Send again: it is already saved, so no row
// is added. Returns true when a row was added.
export async function saveVisitorMessage(db: Db, conversationId: string, content: string): Promise<boolean> {
  const res = await db.query(
    `insert into messages (conversation_id, role, content, tokens)
     select $1::uuid, 'user', $2::text, $3::integer
     where not exists (
       select 1
       from (select role, content from messages
             where conversation_id = $1::uuid
             order by id desc limit 1) as newest
       where newest.role = 'user' and newest.content = $2::text
     )`,
    [conversationId, content, estimateTokens(content)],
  );
  // A new message reopens an ended chat; it is extracted again when it goes quiet (4.11).
  await db.query(
    "update conversations set updated_at = now(), status = 'open', ended_at = null where id = $1",
    [conversationId],
  );
  return res.rowCount === 1;
}

export interface SavedHistory {
  summary: string;
  messages: SavedMessage[];
}

// The summary plus every message after the one it ends at (summary_through),
// oldest first. Without a summary that is the whole chat.
export async function loadHistory(db: Db, conversationId: string): Promise<SavedHistory> {
  const conv = await db.query<{ summary: string; summary_through: string | null }>(
    "select summary, summary_through::text as summary_through from conversations where id = $1",
    [conversationId],
  );
  const row = conv.rows[0];
  if (!row) throw new Error(`conversation ${conversationId} not found`);
  const msgs = await db.query<SavedMessage>(
    `select id::text as id, role, content, tokens
     from messages
     where conversation_id = $1 and ($2::bigint is null or id > $2::bigint)
     order by id`,
    [conversationId, row.summary_through],
  );
  return { summary: row.summary, messages: msgs.rows };
}

// One LLM call as the AI service reports it (services/ai LLMUsage).
export interface CallUsage {
  task: string;
  // Which provider answered (Phase 3); older AI services leave it out.
  provider?: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
  latency_ms: number;
  time_to_first_token_ms?: number | null;
  prompt_version?: string | null;
  // 10.1: input tokens written to / read from the prompt cache (not in input_tokens).
  cache_write_tokens?: number;
  cache_read_tokens?: number;
}

// 10.3: how long the visitor waited, from the message arriving at apps/api.
export interface ReplyTiming {
  firstTokenMs?: number | null;
  responseMs?: number | null;
  fromCache?: boolean;
}

export interface ReplyToSave {
  timing?: ReplyTiming;
  conversationId: string;
  reply: string;
  replyTokens: number;
  usage: CallUsage[];
  // A new rolling summary and the id of the last message it covers (2.6).
  summary: { text: string; throughId: string } | null;
  // Knowledge chunk ids the reply cites (5.9).
  citations?: string[];
}

// Saves the reply, every LLM call and any new summary. Run it inside
// withTransaction: they are saved together or not at all.
export async function saveReply(client: PoolClient, r: ReplyToSave): Promise<string> {
  const msg = await client.query<{ id: string }>(
    `insert into messages (conversation_id, role, content, tokens, citations, first_token_ms, response_ms, from_cache)
     values ($1, 'assistant', $2, $3, $4, $5, $6, $7)
     returning id::text as id`,
    [
      r.conversationId, r.reply, r.replyTokens, r.citations?.length ? JSON.stringify(r.citations) : null,
      r.timing?.firstTokenMs ?? null, r.timing?.responseMs ?? null, r.timing?.fromCache ?? false,
    ],
  );
  const messageId = msg.rows[0]!.id;
  await insertCalls(client, r.conversationId, messageId, r.usage);
  if (r.summary) {
    await client.query(
      "update conversations set summary = $2, summary_through = $3 where id = $1",
      [r.conversationId, r.summary.text, r.summary.throughId],
    );
  }
  await client.query("update conversations set updated_at = now() where id = $1", [r.conversationId]);
  return messageId;
}

// A message as the page shows it when a chat is reopened (2.7).
export interface ShownMessage {
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

// Every message of a conversation, oldest first, or null if it doesn't exist.
export async function listMessages(
  db: Db,
  conversationId: string,
  websiteId: string | null = null,
): Promise<ShownMessage[] | null> {
  if (!(await conversationExists(db, conversationId, websiteId))) return null;
  const res = await db.query<{ role: "user" | "assistant"; content: string; created_at: Date }>(
    "select role, content, created_at from messages where conversation_id = $1 order by id",
    [conversationId],
  );
  return res.rows.map((r) => ({ role: r.role, content: r.content, createdAt: r.created_at.toISOString() }));
}

// Saves LLM calls. The chat call is linked to the reply it produced; every other
// call (summary, extraction, brief) produced no message.
export async function insertCalls(
  db: Db,
  conversationId: string | null,
  replyMessageId: string | null,
  usage: CallUsage[],
  // Calls without a conversation (embedding a document) name their organization;
  // with one, a trigger takes it from the conversation (migration 006).
  orgId: string | null = null,
): Promise<void> {
  for (const u of usage) {
    await db.query(
      `insert into llm_calls
         (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms,
          provider, time_to_first_token_ms, prompt_version, org_id, trace_id,
          cache_write_tokens, cache_read_tokens)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        conversationId,
        u.task === "chat" ? replyMessageId : null,
        u.task,
        u.model,
        u.input_tokens,
        u.output_tokens,
        u.cost_usd,
        u.latency_ms,
        u.provider ?? "anthropic",
        u.time_to_first_token_ms ?? null,
        u.prompt_version ?? null,
        orgId,
        // 8.4: links the call to its trace (null when tracing is off).
        currentTraceId(),
        u.cache_write_tokens ?? 0,
        u.cache_read_tokens ?? 0,
      ],
    );
  }
}
