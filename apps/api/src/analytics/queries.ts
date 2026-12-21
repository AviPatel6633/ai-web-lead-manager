// Analytics for one organization (8.3, 8.5). Every query here runs inside
// withTenant, so row-level security already limits it to the signed-in
// organization; the SQL itself only filters by time and website.
import type { Db } from "../db/pool.js";

// A lead at or above this score counts as qualified (Decision B7).
export const QUALIFIED_SCORE = 60;

export interface WebsiteStats {
  website_id: string | null;
  website: string;
  conversations: number;
  leads: number;
  qualified: number;
  won: number;
  conversion_rate: number | null;
  avg_score: number | null;
  cost_usd: number;
  cost_per_qualified_usd: number | null;
  avg_reply_ms: number | null;
  avg_first_token_ms: number | null;
}

// Per website for the last `days` days (conversations started in that window).
export async function websiteStats(db: Db, days: number): Promise<WebsiteStats[]> {
  const r = await db.query<WebsiteStats>(
    `with chats as (
       select c.id, c.website_id from conversations c
       where c.created_at >= now() - make_interval(days => $1)
     ),
     costs as (
       select l.conversation_id, sum(l.cost_usd) as cost,
              avg(l.latency_ms) filter (where l.task = 'chat') as reply_ms,
              avg(l.time_to_first_token_ms) filter (where l.task = 'chat') as ttft_ms
       from llm_calls l join chats on chats.id = l.conversation_id
       group by l.conversation_id
     )
     select chats.website_id,
            coalesce(w.name, 'Test chat page') as website,
            count(*)::int as conversations,
            count(ld.id)::int as leads,
            count(ld.id) filter (where ld.score >= $2)::int as qualified,
            count(ld.id) filter (where ld.status = 'won')::int as won,
            round(count(ld.id) filter (where ld.score >= $2)::numeric / nullif(count(*), 0), 4)::float as conversion_rate,
            round(avg(ld.score), 1)::float as avg_score,
            coalesce(sum(costs.cost), 0)::float as cost_usd,
            round(coalesce(sum(costs.cost), 0) / nullif(count(ld.id) filter (where ld.score >= $2), 0), 4)::float as cost_per_qualified_usd,
            round(avg(costs.reply_ms))::int as avg_reply_ms,
            round(avg(costs.ttft_ms))::int as avg_first_token_ms
     from chats
     left join websites w on w.id = chats.website_id
     left join leads ld on ld.conversation_id = chats.id
     left join costs on costs.conversation_id = chats.id
     group by chats.website_id, w.name
     order by conversations desc`,
    [days, QUALIFIED_SCORE],
  );
  return r.rows;
}

export interface DayStats {
  day: string;
  conversations: number;
  leads: number;
  qualified: number;
  cost_usd: number;
}

// One row per day, days without chats included (for a chart with no gaps).
export async function dailyStats(db: Db, days: number, websiteId: string | null = null): Promise<DayStats[]> {
  const r = await db.query<DayStats>(
    `with days as (
       select generate_series(date_trunc('day', now()) - make_interval(days => $1 - 1), date_trunc('day', now()), interval '1 day') as day
     ),
     chats as (
       select c.id, date_trunc('day', c.created_at) as day from conversations c
       where c.created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1)
         and ($3::uuid is null or c.website_id = $3)
     ),
     cost as (
       select date_trunc('day', l.created_at) as day, sum(l.cost_usd) as cost
       from llm_calls l left join conversations c on c.id = l.conversation_id
       where l.created_at >= date_trunc('day', now()) - make_interval(days => $1 - 1)
         and ($3::uuid is null or c.website_id = $3)
       group by 1
     )
     select to_char(days.day, 'YYYY-MM-DD') as day,
            count(chats.id)::int as conversations,
            count(ld.id)::int as leads,
            count(ld.id) filter (where ld.score >= $2)::int as qualified,
            coalesce(max(cost.cost), 0)::float as cost_usd
     from days
     left join chats on chats.day = days.day
     left join leads ld on ld.conversation_id = chats.id
     left join cost on cost.day = days.day
     group by days.day order by days.day`,
    [days, QUALIFIED_SCORE, websiteId],
  );
  return r.rows;
}

export interface ModelStats {
  model: string;
  provider: string;
  conversations: number;
  qualified: number;
  cost_usd: number;
  cost_per_qualified_usd: number | null;
}

// 8.5: cost per qualified lead per chat model. A conversation belongs to the
// model that wrote most of its replies; all of its calls (summaries, extraction,
// search) count toward that model's cost, because they come with every chat.
export async function modelStats(db: Db, days: number): Promise<ModelStats[]> {
  const r = await db.query<ModelStats>(
    `with chats as (
       select id from conversations where created_at >= now() - make_interval(days => $1)
     ),
     main_model as (
       select distinct on (l.conversation_id) l.conversation_id, l.model, l.provider
       from llm_calls l join chats on chats.id = l.conversation_id
       where l.task = 'chat'
       group by l.conversation_id, l.model, l.provider
       order by l.conversation_id, count(*) desc
     ),
     cost as (
       select l.conversation_id, sum(l.cost_usd) as cost
       from llm_calls l join chats on chats.id = l.conversation_id group by 1
     )
     select mm.model, mm.provider,
            count(*)::int as conversations,
            count(ld.id) filter (where ld.score >= $2)::int as qualified,
            coalesce(sum(cost.cost), 0)::float as cost_usd,
            round(coalesce(sum(cost.cost), 0) / nullif(count(ld.id) filter (where ld.score >= $2), 0), 4)::float as cost_per_qualified_usd
     from main_model mm
     left join cost on cost.conversation_id = mm.conversation_id
     left join leads ld on ld.conversation_id = mm.conversation_id
     group by mm.model, mm.provider
     order by cost_usd desc`,
    [days, QUALIFIED_SCORE],
  );
  return r.rows;
}

export interface Funnel {
  conversations: number;
  engaged: number;
  leads: number;
  qualified: number;
  contacted: number;
  won: number;
}

// Where visitors drop off: chats -> engaged (2+ visitor messages) -> a lead ->
// qualified -> contacted by the team -> won.
export async function funnel(db: Db, days: number): Promise<Funnel> {
  const r = await db.query<Funnel>(
    `with chats as (
       select c.id,
              (select count(*) from messages m where m.conversation_id = c.id and m.role = 'user') as visitor_messages
       from conversations c where c.created_at >= now() - make_interval(days => $1)
     )
     select count(*)::int as conversations,
            count(*) filter (where visitor_messages >= 2)::int as engaged,
            count(ld.id)::int as leads,
            count(ld.id) filter (where ld.score >= $2)::int as qualified,
            count(ld.id) filter (where ld.status in ('contacted', 'won', 'lost'))::int as contacted,
            count(ld.id) filter (where ld.status = 'won')::int as won
     from chats left join leads ld on ld.conversation_id = chats.id`,
    [days, QUALIFIED_SCORE],
  );
  return r.rows[0]!;
}
