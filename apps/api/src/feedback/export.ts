// 8.6: leads the team marked good or bad become eval cases, in the same JSONL
// format as services/ai/evals/golden/leads.jsonl. A "good" lead's fields are the
// expected answer; a "bad" lead's corrections replace the wrong fields.
import type { Db } from "../db/pool.js";
import { redact } from "../security/redact.js";

const FIELDS = ["name", "company", "email", "phone", "budget", "timeline"] as const;
const INTENTS = ["high", "medium", "low", "none"];

export interface EvalCase {
  id: string;
  title: string;
  note: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  expected: Record<string, string | null | string[]>;
  intent: string[];
  score_range: [number, number];
}

// Words from the (corrected) need, for the keyword check the eval uses.
export function needKeywords(need: string | null): string[] {
  if (!need) return [];
  const stop = new Set(["with", "that", "this", "from", "their", "they", "want", "wants", "need", "needs", "would", "like", "about", "some"]);
  const words = need.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? [];
  return [...new Set(words.filter((w) => !stop.has(w)))].slice(0, 4);
}

export async function feedbackCases(db: Db, orgId: string | null, opts: { redact: boolean }): Promise<EvalCase[]> {
  const leads = await db.query(
    `select l.*, c.id as conv_id from leads l join conversations c on c.id = l.conversation_id
     where l.feedback is not null and ($1::uuid is null or l.org_id = $1)
     order by l.feedback_at`,
    [orgId],
  );
  const out: EvalCase[] = [];
  for (const lead of leads.rows) {
    const msgs = await db.query<{ role: "user" | "assistant"; content: string }>(
      "select role, content from messages where conversation_id = $1 order by id",
      [lead.conv_id],
    );
    const fixed: Record<string, unknown> = { ...lead, ...(lead.corrections ?? {}) };
    const expected: Record<string, string | null | string[]> = {};
    for (const f of FIELDS) expected[f] = (fixed[f] as string | null) ?? null;
    expected.need_keywords = needKeywords(fixed.need as string | null);
    let messages = msgs.rows.map(({ role, content }) => ({ role, content }));
    if (opts.redact) {
      // Masked in the chat, so the extraction can't find them: expect nothing.
      messages = messages.map((m) => ({ ...m, content: redact(m.content) }));
      expected.email = null;
      expected.phone = null;
    }
    const good = lead.feedback === "good";
    out.push({
      id: `fb-${String(lead.id).slice(0, 8)}`,
      title: `${good ? "Confirmed" : "Corrected"} lead from ${new Date(lead.created_at).toISOString().slice(0, 10)}`,
      note: String(lead.feedback_note ?? ""),
      messages,
      expected,
      intent: good ? [lead.intent] : INTENTS,
      score_range: good ? [Math.max(0, lead.score - 10), Math.min(100, lead.score + 10)] : [0, 100],
    });
  }
  return out;
}
