// Leads (4.1, 4.11): one per conversation, upserted by the extract_lead job.
import type { Pool, PoolClient } from "../db/pool.js";

type Db = Pool | PoolClient;

// A lead as services/ai returns it (POST /leads/extract).
export interface ExtractedLead {
  name: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
  need: string | null;
  budget: string | null;
  timeline: string | null;
  intent: "high" | "medium" | "low" | "none";
  confidence: number;
  source_quotes: Record<string, string>;
  score: number;
  score_reasons: string[];
  summary: string;
  reasoning: string;
  prompt_version: string;
}

const INTENTS = ["high", "medium", "low", "none"];
const TEXT_FIELDS = ["name", "company", "email", "phone", "need", "budget", "timeline"] as const;

export function parseExtractedLead(x: unknown): ExtractedLead | null {
  const l = x as Record<string, unknown>;
  if (typeof l !== "object" || l === null) return null;
  for (const f of TEXT_FIELDS) if (l[f] !== null && typeof l[f] !== "string") return null;
  if (!INTENTS.includes(l.intent as string)) return null;
  if (typeof l.confidence !== "number" || !Number.isInteger(l.score)) return null;
  if (typeof l.summary !== "string" || typeof l.reasoning !== "string") return null;
  if (!Array.isArray(l.score_reasons) || typeof l.source_quotes !== "object" || l.source_quotes === null) return null;
  return l as unknown as ExtractedLead;
}

// Insert or update the conversation's lead. The status a salesperson set is kept.
export async function upsertLead(
  db: Db,
  conversationId: string,
  lead: ExtractedLead,
  extractedThrough: string | null,
): Promise<{ id: string; created: boolean }> {
  const res = await db.query<{ id: string; created: boolean }>(
    `insert into leads (conversation_id, name, company, email, phone, need, budget, timeline, intent,
                        confidence, score, score_reasons, summary, reasoning, source_quotes,
                        prompt_version, extracted_through, extracted_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, now())
     on conflict (conversation_id) do update set
       name = excluded.name, company = excluded.company, email = excluded.email,
       phone = excluded.phone, need = excluded.need, budget = excluded.budget,
       timeline = excluded.timeline, intent = excluded.intent, confidence = excluded.confidence,
       score = excluded.score, score_reasons = excluded.score_reasons, summary = excluded.summary,
       reasoning = excluded.reasoning, source_quotes = excluded.source_quotes,
       prompt_version = excluded.prompt_version, extracted_through = excluded.extracted_through,
       extracted_at = now(), updated_at = now()
     returning id::text, (xmax = 0) as created`,
    [
      conversationId, lead.name, lead.company, lead.email, lead.phone, lead.need, lead.budget,
      lead.timeline, lead.intent, Math.round(lead.confidence * 100) / 100, lead.score,
      JSON.stringify(lead.score_reasons), lead.summary, lead.reasoning,
      JSON.stringify(lead.source_quotes), lead.prompt_version, extractedThrough,
    ],
  );
  return res.rows[0]!;
}

export interface LeadRow extends ExtractedLead {
  id: string;
  conversation_id: string;
  status: "new" | "contacted" | "won" | "lost";
  extracted_at: Date;
  created_at: Date;
}

export async function listLeads(db: Db, limit = 50): Promise<LeadRow[]> {
  const res = await db.query<LeadRow>(
    `select id, conversation_id, name, company, email, phone, need, budget, timeline, intent,
            confidence::float as confidence, score, score_reasons, summary, reasoning, source_quotes,
            prompt_version, status, extracted_at, created_at
     from leads order by created_at desc limit $1`,
    [limit],
  );
  return res.rows;
}
