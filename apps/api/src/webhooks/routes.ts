// Webhooks on the dashboard (9.7): add an endpoint, see its recent deliveries,
// send a test, remove it. Admins only; needs the organization's webhooks feature.
import type { Request, Response, Router } from "express";
import { requireRole, signedIn } from "../auth/middleware.js";
import type { Pool } from "../db/pool.js";
import { queueOf, type JobQueue } from "../jobs/jobQueue.js";
import { featureOn } from "../orgs/features.js";
import { tenant } from "../orgs/tenantRoute.js";
import { newWebhookSecret, WEBHOOK_EVENTS, webhookUrlProblem } from "./deliver.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function webhooksOn(_req: Request, res: Response, next: () => void) {
  if (!featureOn(signedIn(res).org!.features, "webhooks")) {
    res.status(403).json({ detail: "Webhooks are not switched on for your organization", code: "feature_off" });
    return;
  }
  next();
}

export function addWebhookRoutes(
  router: Router,
  deps: { db: Pool; queue?: JobQueue; checkUrl?: (url: string) => Promise<string | null> },
): void {
  const { db } = deps;
  const admin = requireRole("admin");
  const checkUrl = deps.checkUrl ?? ((url: string) => webhookUrlProblem(url));

  router.get("/webhooks", admin, webhooksOn, tenant(db, async (_req, res, client) => {
    const hooks = await client.query("select id, url, events, active, created_at from webhooks order by created_at");
    const deliveries = await client.query(
      `select id, webhook_id, event, status, attempts, response_status, last_error, created_at, delivered_at
       from (select *, row_number() over (partition by webhook_id order by created_at desc) as n from webhook_deliveries) d
       where n <= 10 order by created_at desc`,
    );
    res.json({
      events: WEBHOOK_EVENTS,
      webhooks: hooks.rows.map((h) => ({ ...h, deliveries: deliveries.rows.filter((d) => d.webhook_id === h.id) })),
    });
  }));

  router.post("/webhooks", admin, webhooksOn, async (req: Request, res: Response, next) => {
    const url = typeof req.body?.url === "string" ? req.body.url.trim().slice(0, 500) : "";
    const problem = await checkUrl(url);
    if (problem) {
      res.status(422).json({ detail: problem });
      return;
    }
    const events = Array.isArray(req.body?.events)
      ? req.body.events.filter((e: unknown) => (WEBHOOK_EVENTS as readonly string[]).includes(String(e)))
      : ["lead.created"];
    return tenant(db, async (_req, res2, client) => {
      const secret = newWebhookSecret();
      const row = await client.query(
        "insert into webhooks (url, secret, events) values ($1, $2, $3) returning id, url, events, active, created_at",
        [url, secret, events.length ? events : ["lead.created"]],
      );
      // The secret is shown once; the receiver keeps it to check signatures.
      res2.status(201).json({ ...row.rows[0], secret });
    })(req, res, next);
  });

  router.delete("/webhooks/:id", admin, webhooksOn, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const r = UUID.test(id) ? await client.query("delete from webhooks where id = $1", [id]) : { rowCount: 0 };
    res.status(r.rowCount ? 204 : 404).end();
  }));

  // A sample lead.created delivery, so the receiver can be checked end to end.
  router.post("/webhooks/:id/test", admin, webhooksOn, tenant(db, async (req, res, client, orgId) => {
    const id = String(req.params.id);
    const hook = UUID.test(id) ? (await client.query("select id from webhooks where id = $1 and active", [id])).rows[0] : null;
    if (!hook) {
      res.status(404).json({ detail: "Webhook not found" });
      return;
    }
    const payload = {
      event: "lead.created",
      test: true,
      created_at: new Date().toISOString(),
      data: { id: "00000000-0000-4000-8000-000000000000", name: "Test Lead", email: "test@example.com", need: "A test from AI Web Lead Manager", score: 75 },
    };
    const row = await client.query<{ id: string }>(
      "insert into webhook_deliveries (org_id, webhook_id, event, payload) values ($1, $2, 'lead.created', $3) returning id",
      [orgId, id, JSON.stringify(payload)],
    );
    await queueOf(deps).enqueue("deliver_webhook", { deliveryId: row.rows[0]!.id }, { maxAttempts: 1 });
    res.status(202).json({ deliveryId: row.rows[0]!.id });
  }));
}
