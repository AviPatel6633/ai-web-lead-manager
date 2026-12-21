// Usage reports on the chat tables (Roadmap step 2.9). These are the first
// versions of the numbers the dashboard shows in Phase 8.
import type { Pool } from "../db/pool.js";

export interface ConversationCost {
  id: string;
  calls: number;
  totalCostUsd: string; // numeric as text, so no float rounding
}

// The cost of each conversation, most expensive first. Chats with no LLM call show 0.
export async function costPerConversation(db: Pool): Promise<ConversationCost[]> {
  const r = await db.query(
    `select c.id, count(l.id)::int as calls, coalesce(sum(l.cost_usd), 0)::text as total_cost_usd
       from conversations c
       left join llm_calls l on l.conversation_id = c.id
      group by c.id
      order by coalesce(sum(l.cost_usd), 0) desc, c.id`,
  );
  return r.rows.map((x) => ({ id: x.id, calls: x.calls, totalCostUsd: x.total_cost_usd }));
}

export interface TaskCost {
  task: string;
  calls: number;
  totalCostUsd: string;
  avgInputTokens: number;
}

// Calls, cost and average input tokens per task (chat, summary, ...).
export async function costPerTask(db: Pool): Promise<TaskCost[]> {
  const r = await db.query(
    `select task, count(*)::int as calls, sum(cost_usd)::text as total_cost_usd,
            round(avg(input_tokens))::int as avg_input_tokens
       from llm_calls
      group by task
      order by sum(cost_usd) desc`,
  );
  return r.rows.map((x) => ({
    task: x.task,
    calls: x.calls,
    totalCostUsd: x.total_cost_usd,
    avgInputTokens: x.avg_input_tokens,
  }));
}

export interface TurnAverages {
  avgVisitorMessages: string;
  avgMessages: string;
}

// Average visitor messages and average messages per conversation (2 decimals).
export async function averageTurns(db: Pool): Promise<TurnAverages> {
  const r = await db.query(
    `select round(avg(visitor), 2)::text as avg_visitor, round(avg(total), 2)::text as avg_total
       from (select c.id,
                    count(m.id) filter (where m.role = 'user') as visitor,
                    count(m.id) as total
               from conversations c left join messages m on m.conversation_id = c.id
              group by c.id) per_chat`,
  );
  return { avgVisitorMessages: r.rows[0].avg_visitor ?? "0", avgMessages: r.rows[0].avg_total ?? "0" };
}

export interface LongChat {
  conversationId: string;
  messages: number;
  title: string;
}

// The longest chats, with the first visitor message as a title.
export async function longestChats(db: Pool, limit = 3): Promise<LongChat[]> {
  const r = await db.query(
    `select m.conversation_id, count(*)::int as messages,
            (select content from messages f
              where f.conversation_id = m.conversation_id and f.role = 'user'
              order by f.id limit 1) as title
       from messages m
      group by m.conversation_id
      order by count(*) desc, m.conversation_id
      limit $1`,
    [limit],
  );
  return r.rows.map((x) => ({ conversationId: x.conversation_id, messages: x.messages, title: x.title }));
}

export interface WaitingVisitor {
  conversationId: string;
  waitingMessage: string;
  createdAt: Date;
}

// Conversations whose last message is the visitor's: the bot never answered it.
export async function visitorsWaiting(db: Pool): Promise<WaitingVisitor[]> {
  const r = await db.query(
    `select distinct on (conversation_id) conversation_id, role, content, created_at
       from messages
      order by conversation_id, id desc`,
  );
  return r.rows
    .filter((x) => x.role === "user")
    .map((x) => ({ conversationId: x.conversation_id, waitingMessage: x.content, createdAt: x.created_at }))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

export interface DailyCost {
  day: string; // YYYY-MM-DD in UTC
  chats: number;
  calls: number;
  totalCostUsd: string;
}

// Cost per UTC day.
export async function costPerDay(db: Pool): Promise<DailyCost[]> {
  const r = await db.query(
    `select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day,
            count(distinct conversation_id)::int as chats, count(*)::int as calls,
            sum(cost_usd)::text as total_cost_usd
       from llm_calls
      group by 1
      order by 1`,
  );
  return r.rows.map((x) => ({ day: x.day, chats: x.chats, calls: x.calls, totalCostUsd: x.total_cost_usd }));
}
