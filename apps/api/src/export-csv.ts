// `npm run export-csv -- [--org <id>] [--days 90] [--out <folder>]`
// Writes CSV files for the pandas notebook (8.8): llm_calls.csv, leads.csv,
// conversations.csv. Leads carry no names, emails or phone numbers: the
// analysis needs scores and outcomes, not who the visitors were.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, loadEnvFile } from "./config.js";
import { createPool } from "./db/pool.js";

loadEnvFile();
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const org = flag("--org") ?? null;
const days = Number(flag("--days") ?? 90);
const out = flag("--out") ?? fileURLToPath(new URL("../../../services/ai/notebooks/data", import.meta.url));

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]!);
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return "";
    const s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

const QUERIES: Record<string, string> = {
  "llm_calls.csv": `select l.id, l.org_id, l.conversation_id, c.website_id, l.task, l.provider, l.model, l.prompt_version,
      l.input_tokens, l.output_tokens, l.cost_usd, l.latency_ms, l.time_to_first_token_ms, l.created_at
    from llm_calls l left join conversations c on c.id = l.conversation_id
    where l.created_at >= now() - make_interval(days => $1) and ($2::uuid is null or l.org_id = $2)
    order by l.created_at`,
  "leads.csv": `select l.id, l.org_id, l.conversation_id, c.website_id, l.intent, l.score, l.confidence, l.status, l.feedback,
      l.prompt_version, (l.name is not null) as has_name, (l.email is not null or l.phone is not null) as has_contact,
      (l.budget is not null) as has_budget, (l.timeline is not null) as has_timeline, c.variant, l.created_at
    from leads l join conversations c on c.id = l.conversation_id
    where l.created_at >= now() - make_interval(days => $1) and ($2::uuid is null or l.org_id = $2)
    order by l.created_at`,
  "conversations.csv": `select c.id, c.org_id, c.website_id, c.status, c.variant, c.created_at, c.ended_at,
      (select count(*) from messages m where m.conversation_id = c.id and m.role = 'user') as visitor_messages,
      (select count(*) from messages m where m.conversation_id = c.id and m.role = 'assistant') as replies
    from conversations c
    where c.created_at >= now() - make_interval(days => $1) and ($2::uuid is null or c.org_id = $2)
    order by c.created_at`,
};

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = createPool(loadConfig().databaseUrl);
  try {
    await mkdir(out, { recursive: true });
    for (const [file, sql] of Object.entries(QUERIES)) {
      const r = await db.query(sql, [days, org]);
      await writeFile(join(out, file), toCsv(r.rows));
      console.log(`${file}: ${r.rowCount} rows`);
    }
    console.log(`Written to ${out}`);
  } finally {
    await db.end();
  }
}
