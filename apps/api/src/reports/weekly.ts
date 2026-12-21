// 12.6 The weekly report for a pilot business: lead quality and AI cost, as
// Markdown to paste into an email or a doc. Every query runs inside the
// business's row-level security (withTenant), like the dashboard.
import type { PoolClient } from "pg";
import { funnel, QUALIFIED_SCORE, websiteStats } from "../analytics/queries.js";
import { latencyReport } from "../analytics/latency.js";

export interface WeeklyNumbers {
  days: number;
  funnel: Awaited<ReturnType<typeof funnel>>;
  costUsd: number;
  topLeads: Array<{ name: string | null; company: string | null; score: number; need: string | null; status: string }>;
  corrections: number;
  safety: Array<{ kind: string; n: number }>;
  replyP95Ms: number | null;
  firstTokenP95Ms: number | null;
  fromCache: number;
}

export async function weeklyNumbers(client: PoolClient, days = 7): Promise<WeeklyNumbers> {
  const f = await funnel(client, days);
  const cost = (await websiteStats(client, days)).reduce((s, w) => s + Number(w.cost_usd), 0);
  const top = await client.query(
    `select l.name, l.company, l.score, l.need, l.status from leads l
     join conversations c on c.id = l.conversation_id
     where c.created_at >= now() - make_interval(days => $1) and l.score >= $2
     order by l.score desc, l.created_at desc limit 5`,
    [days, QUALIFIED_SCORE],
  );
  const corrections = await client.query<{ n: number }>(
    `select count(*)::int as n from leads where feedback = 'bad' and coalesce(feedback_at, updated_at) >= now() - make_interval(days => $1)`,
    [days],
  );
  const safety = await client.query<{ kind: string; n: number }>(
    `select kind, count(*)::int as n from safety_events where created_at >= now() - make_interval(days => $1)
     group by kind order by n desc`,
    [days],
  );
  const speed = await latencyReport(client, days, { firstTokenMs: 1500, replyMs: 4000 });
  return {
    days,
    funnel: f,
    costUsd: cost,
    topLeads: top.rows,
    corrections: corrections.rows[0]!.n,
    safety: safety.rows,
    replyP95Ms: speed.reply.p95,
    firstTokenP95Ms: speed.firstToken.p95,
    fromCache: speed.fromCache,
  };
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const usd = (n: number) => `$${n.toFixed(2)}`;
const secs = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);

const SAFETY: Record<string, string> = {
  injection: "tried to change the assistant's rules",
  indirect_injection: "a document contained instructions (removed)",
  invented_price: "a price not in your documents was held back",
  unknown_link: "a link to an unknown site was removed",
  input_flagged: "a message was flagged",
  output_flagged: "a reply was replaced",
  off_topic: "off-topic requests",
  rate_limited: "too many messages from one visitor",
};

export function weeklyMarkdown(business: string, n: WeeklyNumbers, today = new Date()): string {
  const f = n.funnel;
  const lines = [
    `# ${business}: website chat, last ${n.days} days`,
    `_Week ending ${today.toISOString().slice(0, 10)}_`,
    "",
    "## Leads",
    "",
    "| | |",
    "|---|---:|",
    `| Chats | ${f.conversations} |`,
    `| Visitors who replied at least twice | ${f.engaged} (${pct(f.engaged, f.conversations)}) |`,
    `| Leads | ${f.leads} |`,
    `| Qualified leads (score ${QUALIFIED_SCORE}+) | ${f.qualified} (${pct(f.qualified, f.leads)} of leads) |`,
    `| Contacted by your team | ${f.contacted} |`,
    `| Won | ${f.won} |`,
    "",
  ];
  if (n.topLeads.length > 0) {
    lines.push("Best leads this week:", "");
    for (const l of n.topLeads) {
      const who = [l.name, l.company].filter(Boolean).join(", ") || "No name given";
      lines.push(`- **${who}** (score ${l.score}, ${l.status}): ${l.need ?? "need not stated"}`);
    }
    lines.push("");
  }
  lines.push(
    "## Cost and speed",
    "",
    `- AI cost: **${usd(n.costUsd)}**${f.qualified ? `, ${usd(n.costUsd / f.qualified)} per qualified lead` : ""}.`,
    `- Replies: slowest 5% took ${secs(n.replyP95Ms)} in full, first words in ${secs(n.firstTokenP95Ms)}.`,
  );
  if (n.fromCache > 0) lines.push(`- ${n.fromCache} replies were reused answers to common first questions (no AI cost).`);
  lines.push("", "## Quality", "");
  lines.push(
    n.corrections > 0
      ? `- Your team corrected ${n.corrections} lead${n.corrections === 1 ? "" : "s"}; those become test cases for the next improvement.`
      : "- No lead corrections this week.",
  );
  if (n.safety.length === 0) lines.push("- No safety events.");
  for (const s of n.safety) lines.push(`- ${s.n} × ${SAFETY[s.kind] ?? s.kind}`);
  lines.push("");
  return lines.join("\n");
}
