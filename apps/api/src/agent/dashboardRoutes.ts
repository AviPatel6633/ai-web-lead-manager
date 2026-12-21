// The assistant on the dashboard (9.1, 9.3): ask it something, see what it did,
// and approve or reject each email it drafted. Nothing is sent until a person
// (member role or higher) approves that one email.
import type { Request, Response, Router } from "express";
import { requireRole, signedIn } from "../auth/middleware.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";
import { insertCalls, type CallUsage } from "../chat/repository.js";
import { emailSender } from "../email/sender.js";
import { featureOn } from "../orgs/features.js";
import { getOrg, limitReached } from "../orgs/repository.js";
import { tenant } from "../orgs/tenantRoute.js";
import { traceHeaders, withSpan } from "../telemetry/tracing.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A run makes up to 8 model calls; leave room for each to retry.
const AGENT_TIMEOUT_MS = 180_000;

export interface AgentDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
}

function agentOn(_req: Request, res: Response, next: () => void) {
  if (!featureOn(signedIn(res).org!.features, "agent")) {
    res.status(403).json({ detail: "The assistant is not switched on for your organization", code: "feature_off" });
    return;
  }
  next();
}

export function addAgentRoutes(router: Router, deps: AgentDeps): void {
  const { config, db } = deps;
  const member = requireRole("member");
  const viewer = requireRole("viewer");

  router.post("/agent/runs", member, agentOn, async (req: Request, res: Response) => {
    const auth = signedIn(res);
    const orgId = auth.org!.id;
    const request = typeof req.body?.request === "string" ? req.body.request.trim().slice(0, 2000) : "";
    const engine = req.body?.engine === "graph" ? "graph" : "loop";
    if (!request) {
      res.status(422).json({ detail: "Ask the assistant something" });
      return;
    }
    const org = await getOrg(db, orgId);
    const limit = org ? await limitReached(db, org, false) : null;
    if (limit) {
      res.status(403).json(limit);
      return;
    }
    const run = await withTenant(db, orgId, (c) =>
      c.query<{ id: string }>("insert into agent_runs (user_id, request, engine) values ($1, $2, $3) returning id", [auth.user.id, request, engine]),
    );
    const runId = run.rows[0]!.id;

    const result = await withSpan("agent run", { "org.id": orgId, "agent.engine": engine }, async () => {
      try {
        const upstream = await deps.fetch(`${config.aiServiceUrl}/agent/run`, {
          method: "POST",
          headers: { "content-type": "application/json", ...traceHeaders() },
          body: JSON.stringify({ request, org_id: orgId, run_id: runId, engine }),
          signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
        });
        const body = (await upstream.json().catch(() => ({}))) as Record<string, unknown>;
        if (!upstream.ok || typeof body.answer !== "string") {
          return { error: typeof body.detail === "string" ? body.detail : `AI service returned ${upstream.status}` };
        }
        return { body };
      } catch (err) {
        return { error: err instanceof DOMException && err.name === "TimeoutError" ? "The assistant took too long" : "AI service unavailable" };
      }
    });

    if ("error" in result) {
      await withTenant(db, orgId, (c) =>
        c.query("update agent_runs set status = 'failed', error = $2, finished_at = now() where id = $1", [runId, result.error]),
      );
      res.status(502).json({ detail: result.error, runId });
      return;
    }
    const body = result.body;
    await withTenant(db, orgId, async (c) => {
      await c.query(
        "update agent_runs set status = 'done', answer = $2, steps = $3, finished_at = now() where id = $1",
        [runId, body.answer, JSON.stringify(body.steps ?? [])],
      );
    });
    // The assistant's LLM calls count toward the organization's month (7.6).
    await insertCalls(db, null, null, (Array.isArray(body.usage) ? body.usage : []) as CallUsage[], orgId);
    res.status(201).json(await loadRun(db, orgId, runId));
  });

  router.get("/agent/runs", viewer, agentOn, tenant(db, async (_req, res, client) => {
    const runs = await client.query(
      `select r.id, r.request, r.status, r.answer, r.error, r.engine, r.created_at, u.name as user_name,
              (select count(*)::int from agent_actions a where a.run_id = r.id and a.status = 'pending') as pending
       from agent_runs r left join users u on u.id = r.user_id order by r.created_at desc limit 20`,
    );
    res.json({ runs: runs.rows });
  }));

  router.get("/agent/runs/:id", viewer, agentOn, async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const run = UUID.test(id) ? await loadRun(db, signedIn(res).org!.id, id) : null;
    if (!run) {
      res.status(404).json({ detail: "Run not found" });
      return;
    }
    res.json(run);
  });

  router.get("/agent/actions", viewer, agentOn, tenant(db, async (req, res, client) => {
    const status = ["pending", "sent", "rejected", "failed"].includes(String(req.query.status)) ? String(req.query.status) : "pending";
    const rows = await client.query(
      `select a.id, a.run_id, a.lead_id, a.kind, a.payload, a.status, a.error, a.created_at, l.name as lead_name
       from agent_actions a left join leads l on l.id = a.lead_id where a.status = $1 order by a.created_at desc limit 50`,
      [status],
    );
    res.json({ actions: rows.rows });
  }));

  // 9.3: a person approves one draft (and may edit its subject and body first).
  router.post("/agent/actions/:id/approve", member, agentOn, async (req: Request, res: Response) => {
    const auth = signedIn(res);
    const orgId = auth.org!.id;
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Draft not found" });
      return;
    }
    // Claim it first, so two clicks can't send it twice.
    const claimed = await withTenant(db, orgId, async (c) => {
      const row = await c.query<{ payload: { to: string; subject: string; body: string } }>(
        `update agent_actions set status = 'approved', decided_by = $2, decided_at = now()
         where id = $1 and status = 'pending' returning payload`,
        [id, auth.user.id],
      );
      return row.rows[0] ?? null;
    });
    if (!claimed) {
      res.status(409).json({ detail: "This draft was already approved, rejected or sent" });
      return;
    }
    const subject = typeof req.body?.subject === "string" && req.body.subject.trim() ? req.body.subject.trim().slice(0, 150) : claimed.payload.subject;
    const body = typeof req.body?.body === "string" && req.body.body.trim() ? req.body.body.trim().slice(0, 4000) : claimed.payload.body;
    const email = { to: claimed.payload.to, subject, body, replyTo: auth.user.email };
    try {
      const sender = emailSender(config, deps.fetch);
      const sent = await sender.send(email);
      await withTenant(db, orgId, async (c) => {
        await c.query("update agent_actions set status = 'sent', payload = $2 where id = $1", [id, JSON.stringify({ to: email.to, subject, body })]);
        await c.query(
          `insert into outbox (org_id, action_id, to_address, subject, body, provider, provider_message_id)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [orgId, id, email.to, subject, body, sender.name, sent.id],
        );
      });
      res.json({ id, status: "sent", provider: sender.name });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("Sending an approved email failed:", message);
      await withTenant(db, orgId, (c) => c.query("update agent_actions set status = 'failed', error = $2 where id = $1", [id, message]));
      res.status(502).json({ detail: "The email could not be sent", id });
    }
  });

  router.post("/agent/actions/:id/reject", member, agentOn, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const r = UUID.test(id)
      ? await client.query(
          "update agent_actions set status = 'rejected', decided_by = $2, decided_at = now() where id = $1 and status = 'pending'",
          [id, signedIn(res).user.id],
        )
      : { rowCount: 0 };
    res.status(r.rowCount ? 204 : 409).end();
  }));
}

async function loadRun(db: Pool, orgId: string, id: string) {
  return withTenant(db, orgId, async (c) => {
    const run = (await c.query("select id, request, status, answer, steps, error, engine, created_at, finished_at from agent_runs where id = $1", [id])).rows[0];
    if (!run) return null;
    const actions = await c.query(
      `select a.id, a.lead_id, a.kind, a.payload, a.status, a.error, l.name as lead_name
       from agent_actions a left join leads l on l.id = a.lead_id where a.run_id = $1 order by a.created_at`,
      [id],
    );
    return { ...run, actions: actions.rows };
  });
}
