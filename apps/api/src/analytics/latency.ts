// 10.3 Latency budget: p50 and p95 of how long visitors wait, and of each kind
// of LLM call, over the last N days, against the targets in Phase-10-Design.md.
import type { Db } from "../db/pool.js";

export interface Budget {
  firstTokenMs: number;
  replyMs: number;
}

export interface Percentiles {
  count: number;
  p50: number | null;
  p95: number | null;
}

export interface LatencyReport {
  days: number;
  budget: Budget;
  // What the visitor saw, measured in apps/api (streamed chats for first token).
  firstToken: Percentiles & { withinBudget: boolean | null };
  reply: Percentiles & { withinBudget: boolean | null };
  fromCache: number;
  // Each kind of LLM call, as services/ai measured it.
  byTask: Array<{ task: string } & Percentiles & { ttftP95: number | null }>;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v)));

export async function latencyReport(db: Db, days: number, budget: Budget): Promise<LatencyReport> {
  const turns = await db.query(
    `select count(first_token_ms)::int as ft_count,
            percentile_cont(0.5) within group (order by first_token_ms) as ft_p50,
            percentile_cont(0.95) within group (order by first_token_ms) as ft_p95,
            count(response_ms)::int as r_count,
            percentile_cont(0.5) within group (order by response_ms) as r_p50,
            percentile_cont(0.95) within group (order by response_ms) as r_p95,
            count(*) filter (where from_cache)::int as from_cache
     from messages m join conversations c on c.id = m.conversation_id
     where m.role = 'assistant' and m.created_at >= now() - make_interval(days => $1)`,
    [days],
  );
  const calls = await db.query(
    `select task, count(*)::int as count,
            percentile_cont(0.5) within group (order by latency_ms) as p50,
            percentile_cont(0.95) within group (order by latency_ms) as p95,
            percentile_cont(0.95) within group (order by time_to_first_token_ms) as ttft_p95
     from llm_calls where created_at >= now() - make_interval(days => $1)
     group by task order by p95 desc`,
    [days],
  );
  const t = turns.rows[0];
  const ftP95 = num(t.ft_p95);
  const rP95 = num(t.r_p95);
  return {
    days,
    budget,
    firstToken: { count: t.ft_count, p50: num(t.ft_p50), p95: ftP95, withinBudget: ftP95 === null ? null : ftP95 <= budget.firstTokenMs },
    reply: { count: t.r_count, p50: num(t.r_p50), p95: rP95, withinBudget: rP95 === null ? null : rP95 <= budget.replyMs },
    fromCache: t.from_cache,
    byTask: calls.rows.map((r) => ({ task: r.task, count: r.count, p50: num(r.p50), p95: num(r.p95), ttftP95: num(r.ttft_p95) })),
  };
}
