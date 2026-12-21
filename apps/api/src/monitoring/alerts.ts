// 11.5 The app's own alerts, checked by the worker every few minutes:
// - today's AI spend (all businesses, UTC day) passed DAILY_SPEND_ALERT_USD
// - a business passed 80% of its monthly AI budget
// - background jobs gave up in the last hour (failed for good)
// Each alert is logged as a line starting with "ALERT" (CloudWatch turns those
// into an alarm, monitoring.tf) and emailed to ALERT_EMAIL, once per day or hour.
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { emailSender, type EmailSender } from "../email/sender.js";

export interface Alert {
  kind: string;
  key: string;
  message: string;
  detail?: Record<string, unknown>;
}

export interface AlertDeps {
  config: Config;
  db: Pool;
  fetch?: typeof fetch;
  sender?: EmailSender;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

export async function findAlerts(db: Pool, config: Config, now: Date): Promise<Alert[]> {
  const alerts: Alert[] = [];
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  const hour = iso.slice(0, 13);

  const limit = config.dailySpendAlertUsd ?? 5;
  const spend = await db.query<{ cost: number }>(
    `select coalesce(sum(cost_usd), 0)::float as cost from llm_calls
     where created_at >= date_trunc('day', $1::timestamptz, 'UTC')`,
    [iso],
  );
  const cost = spend.rows[0]!.cost;
  if (cost > limit) {
    alerts.push({
      kind: "daily_spend",
      key: day,
      detail: { cost, limit },
      message: `AI spend today (UTC) is ${usd(cost)}, over the ${usd(limit)} alert limit.`,
    });
  }

  const budgets = await db.query<{ id: string; name: string; budget: number; cost: number }>(
    `select o.id, o.name, o.monthly_budget_usd::float as budget,
            coalesce((select sum(l.cost_usd) from llm_calls l
                      where l.org_id = o.id and l.created_at >= date_trunc('month', $1::timestamptz, 'UTC')), 0)::float as cost
     from organizations o where o.monthly_budget_usd is not null and o.monthly_budget_usd > 0`,
    [iso],
  );
  for (const b of budgets.rows) {
    if (b.cost >= 0.8 * b.budget) {
      alerts.push({
        kind: "org_budget_80",
        key: `${b.id}:${day.slice(0, 7)}`,
        detail: { org: b.id, cost: b.cost, budget: b.budget },
        message:
          `${b.name} has used ${usd(b.cost)} of its ${usd(b.budget)} monthly AI budget ` +
          `(${Math.round((b.cost / b.budget) * 100)}%). Its chat pauses at 100%.`,
      });
    }
  }

  // Jobs in PostgreSQL. With REDIS_URL the worker still logs each failure, and
  // CloudWatch counts those lines.
  const failed = await db.query<{ kind: string; n: number }>(
    `select kind, count(*)::int as n from jobs
     where status = 'failed' and finished_at >= $1::timestamptz - interval '1 hour'
     group by kind order by kind`,
    [iso],
  );
  if (failed.rows.length > 0) {
    const list = failed.rows.map((r) => `${r.kind} x${r.n}`).join(", ");
    alerts.push({
      kind: "failed_jobs",
      key: hour,
      detail: { jobs: failed.rows },
      message: `Background jobs gave up in the last hour: ${list}. Their last error is in the jobs table (last_error).`,
    });
  }
  return alerts;
}

// Logs and emails each alert that was not sent before. Returns the ones sent now.
export async function sendAlerts(deps: AlertDeps, alerts: Alert[]): Promise<Alert[]> {
  const sent: Alert[] = [];
  for (const alert of alerts) {
    const fresh = await deps.db.query(
      "insert into alerts_sent (kind, key, detail) values ($1, $2, $3) on conflict do nothing returning kind",
      [alert.kind, alert.key, JSON.stringify(alert.detail ?? {})],
    );
    if (fresh.rowCount === 0) continue;
    console.error(`ALERT ${alert.kind}: ${alert.message}`);
    sent.push(alert);
    const to = deps.config.alertEmail;
    if (!to) continue;
    try {
      const sender = deps.sender ?? emailSender(deps.config, deps.fetch);
      await sender.send({ to, subject: `[Lead manager] ${alert.kind.replace(/_/g, " ")}`, body: alert.message });
    } catch (err) {
      console.error("Could not email an alert:", err);
    }
  }
  return sent;
}

let lastCheck = 0;

// Called on every worker pass; checks at most every 5 minutes.
export async function checkAlerts(deps: AlertDeps, now = new Date(), force = false): Promise<Alert[]> {
  if (!force && now.getTime() - lastCheck < 5 * 60_000) return [];
  lastCheck = now.getTime();
  return sendAlerts(deps, await findAlerts(deps.db, deps.config, now));
}
