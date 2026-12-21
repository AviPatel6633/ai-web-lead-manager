// Organizations: the business profile the bot uses (7.5) and usage limits (7.6).
import type { Db } from "../db/pool.js";
import { LIST, TEXT, type Website } from "../websites/repository.js";

export interface BusinessSettings {
  // What the business does, in a few sentences.
  about?: string;
  // How the bot should sound: "warm and simple", "formal".
  tone?: string;
  // Questions the bot should try to ask (beyond name, need and contact).
  questions?: string[];
  // Products or services with prices, one per line. Prices listed here may be
  // quoted; any other price is replaced by the output check (6.10).
  products?: string;
  // Shown when the chat is paused (budget spent, website off).
  fallbackContact?: string;
  // Never say or do these (one per line), on top of the built-in rules.
  avoid?: string;
  // 11.8: days a chat (and its lead) is kept after its last message; empty =
  // DATA_RETENTION_DAYS (365).
  retentionDays?: number;
}

const RULES: Record<keyof BusinessSettings, (v: unknown) => unknown> = {
  about: TEXT(1500),
  tone: TEXT(200),
  questions: LIST(10, 200),
  products: TEXT(4000),
  fallbackContact: TEXT(200),
  avoid: TEXT(1000),
  retentionDays: (v) => (Number.isInteger(v) && (v as number) >= 30 && (v as number) <= 3650 ? v : undefined),
};

export function cleanBusinessSettings(input: unknown): BusinessSettings {
  const out: Record<string, unknown> = {};
  if (typeof input !== "object" || input === null) return out;
  for (const [key, rule] of Object.entries(RULES)) {
    const value = rule((input as Record<string, unknown>)[key]);
    if (value !== undefined && value !== "" && !(Array.isArray(value) && value.length === 0)) out[key] = value;
  }
  return out as BusinessSettings;
}

export interface OrgRow {
  id: string;
  name: string;
  slug: string;
  settings: BusinessSettings;
  features: Record<string, boolean>;
  monthly_budget_usd: string | null;
  monthly_conversation_limit: number | null;
  active: boolean;
  created_at: Date;
}

export async function getOrg(db: Db, id: string): Promise<OrgRow | null> {
  const res = await db.query<OrgRow>("select * from organizations where id = $1", [id]);
  return res.rows[0] ?? null;
}

// This calendar month (UTC) so far.
export async function monthUsage(db: Db, orgId: string): Promise<{ costUsd: number; conversations: number }> {
  const res = await db.query<{ cost: string; conversations: number }>(
    `select
       (select coalesce(sum(cost_usd), 0) from llm_calls
         where org_id = $1 and created_at >= date_trunc('month', now())) as cost,
       (select count(*)::int from conversations
         where org_id = $1 and created_at >= date_trunc('month', now())) as conversations`,
    [orgId],
  );
  return { costUsd: Number(res.rows[0]!.cost), conversations: res.rows[0]!.conversations };
}

export type LimitHit = { code: "budget"; detail: string } | null;

// 7.6: has the organization used up its month? Checked before every chat turn.
// A new conversation also counts against the conversation limit.
export async function limitReached(db: Db, org: OrgRow, newConversation: boolean): Promise<LimitHit> {
  if (!org.active) return { code: "budget", detail: "This organization is paused" };
  if (org.monthly_budget_usd === null && org.monthly_conversation_limit === null) return null;
  const used = await monthUsage(db, org.id);
  if (org.monthly_budget_usd !== null && used.costUsd >= Number(org.monthly_budget_usd)) {
    return { code: "budget", detail: "The monthly AI budget is used up" };
  }
  if (newConversation && org.monthly_conversation_limit !== null && used.conversations >= org.monthly_conversation_limit) {
    return { code: "budget", detail: "The monthly conversation limit is reached" };
  }
  return null;
}

// The profile sent to services/ai with every turn: the organization's, with
// the website's own name and any setting the website overrides.
export function businessProfile(org: OrgRow, website: Website | null) {
  const s = org.settings ?? {};
  const w = website?.settings ?? {};
  return {
    name: website?.name || org.name,
    assistant_name: w.assistantName ?? null,
    about: s.about ?? "",
    tone: w.tone || s.tone || "",
    questions: w.questions?.length ? w.questions : (s.questions ?? []),
    products: w.products || s.products || "",
    avoid: s.avoid ?? "",
  };
}
