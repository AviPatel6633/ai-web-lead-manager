// 12.6 The weekly report: numbers for one business only, as readable Markdown.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { withTenant } from "../../src/db/tenant.js";
import { weeklyMarkdown, weeklyNumbers } from "../../src/reports/weekly.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;

beforeAll(async () => {
  db = await freshDatabase("weekly");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate websites, conversations, messages, llm_calls, leads, safety_events restart identity cascade");
  await pool.query("delete from organizations where slug <> 'default'");
});

async function chatWithLead(orgId: string, score: number, name: string, extra: Record<string, unknown> = {}) {
  const site = (await pool.query("insert into websites (org_id, name, site_key) values ($1, 'S', $2) returning id", [orgId, `site_${Math.random().toString(16).slice(2, 14)}`])).rows[0].id;
  const c = (await pool.query("insert into conversations (website_id) values ($1) returning id", [site])).rows[0].id;
  await pool.query("insert into messages (conversation_id, role, content, tokens) values ($1, 'user', 'hi', 1), ($1, 'assistant', 'hello', 1), ($1, 'user', 'more', 1)", [c]);
  await pool.query("insert into llm_calls (conversation_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms) values ($1, 'chat', 'm', 1, 1, 0.02, 1)", [c]);
  await pool.query(
    "insert into leads (conversation_id, name, score, need, status, feedback) values ($1, $2, $3, 'A new website', $4, $5)",
    [c, name, score, extra.status ?? "new", extra.feedback ?? null],
  );
  return c;
}

describe("weekly report (12.6)", () => {
  it("counts one business's leads, cost, quality and safety", async () => {
    const a = (await pool.query("insert into organizations (name, slug) values ('Bloom Dental', 'bloom') returning id")).rows[0].id;
    const b = (await pool.query("insert into organizations (name, slug) values ('Other', 'other') returning id")).rows[0].id;
    const c1 = await chatWithLead(a, 85, "Asha", { status: "won" });
    await chatWithLead(a, 40, "Ravi", { feedback: "bad" });
    await chatWithLead(b, 90, "Not theirs");
    await pool.query("insert into safety_events (conversation_id, kind) values ($1, 'injection')", [c1]);

    const n = await withTenant(pool, a, (client) => weeklyNumbers(client, 7));
    expect(n.funnel).toMatchObject({ conversations: 2, engaged: 2, leads: 2, qualified: 1, won: 1 });
    expect(n.costUsd).toBeCloseTo(0.04);
    expect(n.topLeads.map((l) => l.name)).toEqual(["Asha"]);
    expect(n.corrections).toBe(1);
    expect(n.safety).toEqual([{ kind: "injection", n: 1 }]);

    const md = weeklyMarkdown("Bloom Dental", n, new Date("2026-12-21T00:00:00Z"));
    expect(md).toContain("# Bloom Dental: website chat, last 7 days");
    expect(md).toContain("| Qualified leads (score 60+) | 1 (50% of leads) |");
    expect(md).toContain("- **Asha** (score 85, won): A new website");
    expect(md).toContain("AI cost: **$0.04**, $0.04 per qualified lead.");
    expect(md).toContain("- 1 × tried to change the assistant's rules");
    expect(md).not.toContain("Not theirs");
  });
});
