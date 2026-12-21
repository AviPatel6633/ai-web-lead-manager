// 11.5 The app's own alerts: daily AI spend, a business near its monthly
// budget, and jobs that gave up. Each goes out once. Real PostgreSQL.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../src/config.js";
import { runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import type { Email, EmailSender } from "../../src/email/sender.js";
import { checkAlerts, findAlerts } from "../../src/monitoring/alerts.js";
import { DEFAULT_ORG_ID } from "../../src/orgs/constants.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;
const config: Config = {
  port: 0, aiServiceUrl: "http://ai.test", aiServiceTimeoutMs: 1000, databaseUrl: "unused",
  dailySpendAlertUsd: 5, alertEmail: "alerts@example.com",
};
const NOW = new Date("2026-12-21T10:00:00Z");

beforeAll(async () => {
  db = await freshDatabase("alerts");
  pool = db.pool;
  await runMigrations(pool);
});
afterAll(async () => {
  await db.drop();
});
beforeEach(async () => {
  await pool.query("truncate llm_calls, jobs, alerts_sent restart identity cascade");
  await pool.query("update organizations set monthly_budget_usd = null where id = $1", [DEFAULT_ORG_ID]);
});

async function spend(usd: number, at = NOW) {
  await pool.query(
    "insert into llm_calls (task, model, input_tokens, output_tokens, cost_usd, latency_ms, org_id, created_at) values ('chat', 'm', 1, 1, $1, 1, $2, $3)",
    [usd, DEFAULT_ORG_ID, at],
  );
}

function recorder(): EmailSender & { sent: Email[] } {
  const sent: Email[] = [];
  return { name: "test", sent, send: async (e: Email) => (sent.push(e), { id: String(sent.length) }) };
}

describe("alerts (11.5)", () => {
  it("is quiet under the limits", async () => {
    await spend(4.99);
    expect(await findAlerts(pool, config, NOW)).toEqual([]);
  });

  it("alerts once a day when today's AI spend passes the limit", async () => {
    await spend(3);
    await spend(2.5);
    await spend(100, new Date("2026-12-20T23:00:00Z")); // yesterday doesn't count
    const sender = recorder();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = await checkAlerts({ config, db: pool, sender }, NOW, true);
    expect(first.map((a) => a.kind)).toEqual(["daily_spend"]);
    expect(first[0]!.message).toBe("AI spend today (UTC) is $5.50, over the $5.00 alert limit.");
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^ALERT daily_spend: /));
    expect(sender.sent).toEqual([{ to: "alerts@example.com", subject: "[Lead manager] daily spend", body: first[0]!.message }]);
    expect(await checkAlerts({ config, db: pool, sender }, NOW, true)).toEqual([]);
    expect(sender.sent).toHaveLength(1);
    log.mockRestore();
  });

  it("warns when a business passes 80% of its monthly budget", async () => {
    await pool.query("update organizations set monthly_budget_usd = 5 where id = $1", [DEFAULT_ORG_ID]);
    await spend(4.1, new Date("2026-12-02T10:00:00Z"));
    const alerts = await findAlerts(pool, config, NOW);
    expect(alerts.map((a) => a.kind)).toEqual(["org_budget_80"]);
    expect(alerts[0]!.message).toContain("$4.10 of its $5.00 monthly AI budget (82%)");
  });

  it("reports jobs that gave up in the last hour", async () => {
    await pool.query(
      `insert into jobs (kind, status, attempts, last_error, finished_at) values
         ('extract_lead', 'failed', 5, 'AI service 502', $1), ('extract_lead', 'failed', 5, 'x', $1),
         ('sync_crm', 'failed', 5, 'old', $2)`,
      [new Date(NOW.getTime() - 10 * 60_000), new Date(NOW.getTime() - 3 * 3600_000)],
    );
    const alerts = await findAlerts(pool, config, NOW);
    expect(alerts.map((a) => [a.kind, a.key])).toEqual([["failed_jobs", "2026-12-21T10"]]);
    expect(alerts[0]!.message).toContain("extract_lead x2");
  });

  it("still logs when no alert email is set, and an email failure doesn't stop the rest", async () => {
    await spend(9);
    const broken: EmailSender = { name: "broken", send: async () => { throw new Error("mail down"); } };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const sent = await checkAlerts({ config, db: pool, sender: broken }, NOW, true);
    expect(sent).toHaveLength(1);
    expect(log).toHaveBeenCalledWith("Could not email an alert:", expect.any(Error));
    log.mockRestore();
  });
});

describe("backup status (11.6)", () => {
  it("alerts when the backup is missing, old or failed", async () => {
    const { backupProblem } = await import("../../src/monitoring/alerts.js");
    const { mkdtemp, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = await mkdtemp(join(tmpdir(), "backup-"));
    const file = join(dir, "status.json");
    expect(await backupProblem("", NOW)).toBeNull();
    expect(await backupProblem(file, NOW)).toContain("No backup status");
    await writeFile(file, JSON.stringify({ time: "2026-12-21T02:00:00Z", ok: true }));
    expect(await backupProblem(file, NOW)).toBeNull();
    await writeFile(file, JSON.stringify({ time: "2026-12-21T02:00:00Z", ok: false }));
    expect(await backupProblem(file, NOW)).toContain("failed");
    await writeFile(file, JSON.stringify({ time: "2026-12-19T02:00:00Z", ok: true }));
    expect(await backupProblem(file, NOW)).toContain("more than 36 hours ago");
  });
});
