// Every SQL query about leads and alerts.
import type { Pool, PoolClient } from "../db/pool.js";

type Db = Pool | PoolClient;

export interface LeadFields {
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  need: string | null;
  budget: string | null;
  timeline: string | null;
  location: string | null;
  intent: "hot" | "warm" | "cold";
  summary: string;
  score: number;
}

export interface Lead extends LeadFields {
  id: string;
  conversationId: string;
  clientId: string | null;
  status: "new" | "contacted" | "won" | "lost";
  alertedAt: string | null;
  createdAt: string;
  updatedAt: string;
  pageUrl?: string | null;
}

export const LEAD_STATUSES = ["new", "contacted", "won", "lost"] as const;

interface LeadRow extends LeadFields {
  id: string;
  conversation_id: string;
  client_id: string | null;
  status: Lead["status"];
  alerted_at: Date | null;
  created_at: Date;
  updated_at: Date;
  page_url?: string | null;
}

function toLead(r: LeadRow): Lead {
  return {
    id: String(r.id),
    conversationId: r.conversation_id,
    clientId: r.client_id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    company: r.company,
    need: r.need,
    budget: r.budget,
    timeline: r.timeline,
    location: r.location,
    intent: r.intent,
    summary: r.summary,
    score: r.score,
    status: r.status,
    alertedAt: r.alerted_at?.toISOString() ?? null,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    pageUrl: r.page_url ?? null,
  };
}

// The newest message id of a conversation, and the id the last extraction saw.
export async function extractionState(
  db: Db,
  conversationId: string,
): Promise<{ newestId: string | null; extractedThrough: string | null; userMessages: number }> {
  const res = await db.query<{ newest: string | null; through: string | null; users: string }>(
    `select (select max(id)::text from messages where conversation_id = $1) as newest,
            (select extracted_through::text from leads where conversation_id = $1) as through,
            (select count(*) from messages where conversation_id = $1 and role = 'user') as users`,
    [conversationId],
  );
  const r = res.rows[0]!;
  return { newestId: r.newest, extractedThrough: r.through, userMessages: Number(r.users) };
}

export async function upsertLead(
  db: Db,
  conversationId: string,
  clientId: string | null,
  f: LeadFields,
  throughId: string | null,
): Promise<Lead> {
  const res = await db.query<LeadRow>(
    `insert into leads (conversation_id, client_id, name, email, phone, company, need, budget, timeline,
                        location, intent, summary, score, extracted_through)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     on conflict (conversation_id) do update set
       -- A later extraction never forgets a detail an earlier one found.
       name = coalesce(excluded.name, leads.name),
       email = coalesce(excluded.email, leads.email),
       phone = coalesce(excluded.phone, leads.phone),
       company = coalesce(excluded.company, leads.company),
       need = coalesce(excluded.need, leads.need),
       budget = coalesce(excluded.budget, leads.budget),
       timeline = coalesce(excluded.timeline, leads.timeline),
       location = coalesce(excluded.location, leads.location),
       intent = excluded.intent,
       summary = excluded.summary,
       score = greatest(excluded.score, leads.score),
       extracted_through = excluded.extracted_through,
       updated_at = now()
     returning *`,
    [conversationId, clientId, f.name, f.email, f.phone, f.company, f.need, f.budget, f.timeline,
     f.location, f.intent, f.summary, f.score, throughId],
  );
  return toLead(res.rows[0]!);
}

export async function markAlerted(db: Db, leadId: string): Promise<boolean> {
  // Only one worker wins, so a lead is alerted once.
  const res = await db.query("update leads set alerted_at = now() where id = $1 and alerted_at is null", [leadId]);
  return res.rowCount === 1;
}

export async function recordAlert(
  db: Db,
  leadId: string,
  channel: "email" | "sheet",
  status: "sent" | "failed" | "skipped",
  detail: string,
): Promise<void> {
  await db.query("insert into alerts (lead_id, channel, status, detail) values ($1, $2, $3, $4)", [
    leadId, channel, status, detail.slice(0, 1000),
  ]);
}

export async function listLeads(db: Db, clientId: string, limit = 200): Promise<Lead[]> {
  const res = await db.query<LeadRow>(
    `select l.*, c.page_url from leads l join conversations c on c.id = l.conversation_id
     where l.client_id = $1 order by l.created_at desc limit $2`,
    [clientId, limit],
  );
  return res.rows.map(toLead);
}

export async function getLeadByConversation(db: Db, conversationId: string): Promise<Lead | null> {
  const res = await db.query<LeadRow>("select * from leads where conversation_id = $1", [conversationId]);
  return res.rows[0] ? toLead(res.rows[0]) : null;
}

export async function setLeadStatus(db: Db, id: string, status: Lead["status"]): Promise<Lead | null> {
  const res = await db.query<LeadRow>(
    "update leads set status = $2, updated_at = now() where id = $1 returning *",
    [id, status],
  );
  return res.rows[0] ? toLead(res.rows[0]) : null;
}

export async function listAlerts(db: Db, leadId: string) {
  const res = await db.query<{ channel: string; status: string; detail: string; created_at: Date }>(
    "select channel, status, detail, created_at from alerts where lead_id = $1 order by id",
    [leadId],
  );
  return res.rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() }));
}
