// The customer dashboard's API (7.9): /api/app/*. Every route needs a signed-in
// member of an organization, and every query runs through withTenant, so
// row-level security keeps it inside that organization (7.3).
import { latencyReport } from "../analytics/latency.js";
import { addPrivacyRoutes } from "../privacy/routes.js";
import express, { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool, PoolClient } from "../db/pool.js";
import { tenant } from "./tenantRoute.js";
import { addLeadRoutes } from "./dashboardLeads.js";
import { addAgentRoutes } from "../agent/dashboardRoutes.js";
import { addWebhookRoutes } from "../webhooks/routes.js";
import { addIntegrationRoutes } from "../integrations/routes.js";
import type { JobQueue } from "../jobs/jobQueue.js";
import { saveDocumentUpload } from "../knowledge/routes.js";
import { csrfGuard, requireRole, requireUser, signedIn } from "../auth/middleware.js";
import { ROLE_RANK, type Role } from "../auth/sessions.js";
import { cleanOrigins, cleanSettings, newSiteKey, type Website } from "../websites/repository.js";
import { allFeatures } from "./features.js";
import { cleanEmail, createInvite } from "./invites.js";
import { cleanBusinessSettings, monthUsage } from "./repository.js";

export interface DashboardDeps {
  config: Config;
  db: Pool;
  queue?: JobQueue;
  fetch?: typeof fetch;
  // Tests replace the webhook address check (it resolves DNS).
  checkWebhookUrl?: (url: string) => Promise<string | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES: Role[] = ["owner", "admin", "member", "viewer"];

export function dashboardRouter(deps: DashboardDeps): Router {
  const { config, db } = deps;
  const router = Router();
  router.use(csrfGuard, requireUser(db));
  const viewer = requireRole("viewer");
  const admin = requireRole("admin");

  // --- Overview: this month at a glance ---
  router.get("/overview", viewer, tenant(db, async (_req, res, client, orgId) => {
    const usage = await monthUsage(client, orgId);
    const counts = await client.query<{ leads: number; qualified: number; websites: number; documents: number }>(
      `select
         (select count(*)::int from leads where created_at >= date_trunc('month', now())) as leads,
         (select count(*)::int from leads where created_at >= date_trunc('month', now()) and score >= 60) as qualified,
         (select count(*)::int from websites) as websites,
         (select count(*)::int from documents where status = 'ready') as documents`,
    );
    const org = (await client.query("select monthly_budget_usd, monthly_conversation_limit from organizations")).rows[0];
    res.json({
      month: { ...usage, ...counts.rows[0] },
      limits: {
        monthlyBudgetUsd: org.monthly_budget_usd === null ? null : Number(org.monthly_budget_usd),
        monthlyConversationLimit: org.monthly_conversation_limit,
      },
    });
  }));

  // --- Business profile (7.5) ---
  router.get("/settings", viewer, tenant(db, async (_req, res, client) => {
    const org = (await client.query("select id, name, slug, settings, features, monthly_budget_usd, monthly_conversation_limit from organizations")).rows[0];
    res.json({ ...org, features: allFeatures(org.features) });
  }));

  router.patch("/settings", admin, tenant(db, async (req, res, client) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : null;
    const settings = req.body?.settings === undefined ? null : cleanBusinessSettings(req.body.settings);
    const row = await client.query(
      `update organizations set name = coalesce(nullif($1, ''), name), settings = coalesce($2, settings), updated_at = now()
       returning id, name, slug, settings`,
      [name, settings ? JSON.stringify(settings) : null],
    );
    res.json(row.rows[0]);
  }));

  // --- Websites ---
  router.get("/websites", viewer, tenant(db, async (_req, res, client) => {
    res.json({ websites: (await client.query<Website>("select * from websites order by created_at desc")).rows });
  }));

  router.post("/websites", admin, tenant(db, async (req, res, client, orgId) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const origins = cleanOrigins(req.body?.allowedOrigins ?? []);
    if (!name || origins === null) {
      res.status(422).json({ detail: "name is required; allowedOrigins must be http(s) URLs" });
      return;
    }
    const row = await client.query<Website>(
      `insert into websites (org_id, name, site_key, allowed_origins, settings) values ($1, $2, $3, $4, $5) returning *`,
      [orgId, name, newSiteKey(), origins, JSON.stringify(cleanSettings(req.body?.settings))],
    );
    res.status(201).json(row.rows[0]);
  }));

  router.patch("/websites/:id", admin, tenant(db, async (req, res, client) => {
    const origins = req.body?.allowedOrigins === undefined ? undefined : cleanOrigins(req.body.allowedOrigins);
    if (origins === null || !UUID.test(String(req.params.id))) {
      res.status(422).json({ detail: "allowedOrigins must be http(s) URLs" });
      return;
    }
    const row = await client.query<Website>(
      `update websites set name = coalesce($2, name), allowed_origins = coalesce($3, allowed_origins),
         settings = coalesce($4, settings), active = coalesce($5, active), updated_at = now()
       where id = $1 returning *`,
      [
        req.params.id,
        typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) || null : null,
        origins ?? null,
        req.body?.settings === undefined ? null : JSON.stringify(cleanSettings(req.body.settings)),
        typeof req.body?.active === "boolean" ? req.body.active : null,
      ],
    );
    if (!row.rows[0]) {
      res.status(404).json({ detail: "Website not found" });
      return;
    }
    res.json(row.rows[0]);
  }));

  // --- Knowledge base (7.4): this organization's documents only ---
  router.get("/documents", viewer, tenant(db, async (_req, res, client) => {
    const rows = await client.query(
      `select id, title, filename, source_type, status, error, chunk_strategy, chunk_count, created_at
       from documents order by created_at desc`,
    );
    res.json({ documents: rows.rows });
  }));

  router.post("/documents", admin, express.json({ limit: "15mb" }), async (req: Request, res: Response) => {
    // The upload names its organization from the session, never from the body.
    const r = await saveDocumentUpload(deps, signedIn(res).org!.id, req.body);
    res.status(r.status).json(r.body);
  });

  router.delete("/documents/:id", admin, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const r = UUID.test(id) ? await client.query("delete from documents where id = $1", [id]) : { rowCount: 0 };
    res.status(r.rowCount ? 204 : 404).end();
  }));

  // --- Team and roles (7.7) ---
  router.get("/team", viewer, tenant(db, async (_req, res, client) => {
    const members = await client.query(
      `select u.id, u.email, u.name, m.role, m.created_at, u.last_login_at
       from memberships m join users u on u.id = m.user_id order by m.created_at`,
    );
    const invites = await client.query(
      `select id, email, role, expires_at, created_at from invites
       where accepted_at is null and expires_at > now() order by created_at desc`,
    );
    res.json({ members: members.rows, invites: invites.rows });
  }));

  router.post("/team/invites", admin, tenant(db, async (req, res, client, orgId) => {
    const me = signedIn(res);
    const email = cleanEmail(req.body?.email);
    const role = String(req.body?.role ?? "member") as Role;
    if (!email || !ROLES.includes(role)) {
      res.status(422).json({ detail: "A valid email and a role (owner, admin, member, viewer) are needed" });
      return;
    }
    // Nobody hands out a role above their own.
    if (ROLE_RANK[role] > ROLE_RANK[me.role!]) {
      res.status(403).json({ detail: `Only an owner can invite an ${role}`, code: "role" });
      return;
    }
    const invite = await createInvite(client, { orgId, email, role, invitedBy: me.user.id, appUrl: config.appUrl ?? "" });
    res.status(201).json(invite);
  }));

  router.delete("/team/invites/:id", admin, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const r = UUID.test(id) ? await client.query("delete from invites where id = $1 and accepted_at is null", [id]) : { rowCount: 0 };
    res.status(r.rowCount ? 204 : 404).end();
  }));

  router.patch("/team/:userId", requireRole("owner"), tenant(db, async (req, res, client) => {
    const role = String(req.body?.role ?? "") as Role;
    if (!ROLES.includes(role) || !UUID.test(String(req.params.userId))) {
      res.status(422).json({ detail: "role must be owner, admin, member or viewer" });
      return;
    }
    if (role !== "owner" && (await isLastOwner(client, String(req.params.userId)))) {
      res.status(409).json({ detail: "An organization needs at least one owner" });
      return;
    }
    const r = await client.query("update memberships set role = $2 where user_id = $1", [req.params.userId, role]);
    res.status(r.rowCount ? 204 : 404).end();
  }));

  router.delete("/team/:userId", admin, tenant(db, async (req, res, client) => {
    const me = signedIn(res);
    const userId = String(req.params.userId);
    if (!UUID.test(userId)) {
      res.status(404).json({ detail: "Member not found" });
      return;
    }
    const target = (await client.query<{ role: Role }>("select role from memberships where user_id = $1", [userId])).rows[0];
    if (!target) {
      res.status(404).json({ detail: "Member not found" });
      return;
    }
    if (ROLE_RANK[target.role] > ROLE_RANK[me.role!]) {
      res.status(403).json({ detail: "You can't remove someone with a higher role", code: "role" });
      return;
    }
    if (await isLastOwner(client, userId)) {
      res.status(409).json({ detail: "An organization needs at least one owner" });
      return;
    }
    await client.query("delete from memberships where user_id = $1", [userId]);
    res.status(204).end();
  }));

  // Phase 8: leads, conversations, analytics, feedback, A/B tests.
  addLeadRoutes(router, db);
  // Phase 9: the team's assistant and its drafts waiting for approval.
  addAgentRoutes(router, { config, db, fetch: deps.fetch ?? fetch });
  addWebhookRoutes(router, { db, queue: deps.queue, checkUrl: deps.checkWebhookUrl });
  addIntegrationRoutes(router, { config, db, fetch: deps.fetch ?? fetch, queue: deps.queue });
  // 11.8: erase a chat or a person, retention and the erasure log.
  addPrivacyRoutes(router, { config, db });

  // --- 10.3 How long visitors wait: p50/p95 against the latency budget ---
  router.get("/latency", viewer, tenant(db, async (req, res, client) => {
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 90);
    res.json(await latencyReport(client, days, {
      firstTokenMs: config.latencyBudgetFirstTokenMs ?? 1500,
      replyMs: config.latencyBudgetReplyMs ?? 4000,
    }));
  }));

  // --- Usage this month, per day and per task (7.6) ---
  router.get("/usage", viewer, tenant(db, async (_req, res, client) => {
    const byDay = await client.query(
      `select date_trunc('day', created_at)::date as day, count(*)::int as calls, sum(cost_usd)::float as cost_usd
       from llm_calls where created_at >= date_trunc('month', now()) group by 1 order by 1`,
    );
    const byTask = await client.query(
      `select task, count(*)::int as calls, sum(cost_usd)::float as cost_usd,
              -- 10.1: share of the prompt read from the prompt cache (0 to 1)
              coalesce(sum(cache_read_tokens)::float
                / nullif(sum(input_tokens + cache_read_tokens + cache_write_tokens), 0), 0) as cached_share
       from llm_calls where created_at >= date_trunc('month', now()) group by 1 order by 3 desc`,
    );
    // 10.2: FAQ answer cache, kept answers and how often they were reused.
    const faq = await client.query(
      "select count(*)::int as answers, coalesce(sum(hits), 0)::int as reused from answer_cache where expires_at > now()",
    );
    res.json({ byDay: byDay.rows, byTask: byTask.rows, answerCache: faq.rows[0] });
  }));

  return router;
}

async function isLastOwner(client: PoolClient, userId: string): Promise<boolean> {
  const r = await client.query<{ owners: number; is_owner: boolean }>(
    `select count(*) filter (where role = 'owner')::int as owners,
            bool_or(user_id = $1 and role = 'owner') as is_owner
     from memberships`,
    [userId],
  );
  return r.rows[0]!.is_owner === true && r.rows[0]!.owners <= 1;
}
