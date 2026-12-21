// CRM connection on the dashboard (9.8). The OAuth callback sits outside
// /api/app because HubSpot sends the browser to it; it still needs the same
// signed-in user who started the connect.
import { Router, type Request, type Response } from "express";
import { requireRole, requireUser, signedIn } from "../auth/middleware.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { queueOf, type JobQueue } from "../jobs/jobQueue.js";
import { featureOn } from "../orgs/features.js";
import { tenant } from "../orgs/tenantRoute.js";
import { finishConnect, hubspotConfigured, startConnect } from "./hubspot.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface IntegrationDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
  queue?: JobQueue;
}

function crmOn(_req: Request, res: Response, next: () => void) {
  if (!featureOn(signedIn(res).org!.features, "crm")) {
    res.status(403).json({ detail: "CRM sync is not switched on for your organization", code: "feature_off" });
    return;
  }
  next();
}

// Mounted on the dashboard router (/api/app/...).
export function addIntegrationRoutes(router: Router, deps: IntegrationDeps): void {
  const { config, db } = deps;
  const admin = requireRole("admin");

  router.get("/integrations", requireRole("viewer"), tenant(db, async (_req, res, client) => {
    const row = await client.query("select account_id, created_at, updated_at from integrations where provider = 'hubspot'");
    res.json({ hubspot: { configured: hubspotConfigured(config), connected: Boolean(row.rows[0]), ...(row.rows[0] ?? {}) } });
  }));

  router.post("/integrations/hubspot/connect", admin, crmOn, async (_req: Request, res: Response) => {
    if (!hubspotConfigured(config)) {
      res.status(501).json({ detail: "HubSpot isn't set up on this server (HUBSPOT_CLIENT_ID, HUBSPOT_CLIENT_SECRET, INTEGRATIONS_KEY)" });
      return;
    }
    const auth = signedIn(res);
    res.json({ url: await startConnect(db, config, auth.org!.id, auth.user.id) });
  });

  router.delete("/integrations/hubspot", admin, tenant(db, async (_req, res, client) => {
    const r = await client.query("delete from integrations where provider = 'hubspot'");
    res.status(r.rowCount ? 204 : 404).end();
  }));

  // "Send to HubSpot" on a lead, for leads from before the connection.
  router.post("/integrations/hubspot/leads/:id", requireRole("member"), crmOn, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const found = UUID.test(id) ? await client.query("select 1 from leads where id = $1", [id]) : { rowCount: 0 };
    if (!found.rowCount) {
      res.status(404).json({ detail: "Lead not found" });
      return;
    }
    await queueOf(deps).enqueue("sync_crm", { leadId: id }, { dedupeKey: `hubspot:${id}` });
    res.status(202).json({ queued: true });
  }));
}

// GET /api/integrations/hubspot/callback?code=...&state=...
export function integrationCallbackRouter(deps: IntegrationDeps): Router {
  const router = Router();
  router.get("/integrations/hubspot/callback", requireUser(deps.db), async (req: Request, res: Response) => {
    const back = (q: string) => res.redirect(302, `${deps.config.appUrl}/app/integrations?${q}`);
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    if (req.query.error || !code || !state) {
      back("hubspot=cancelled");
      return;
    }
    try {
      await finishConnect(deps, state, code, signedIn(res).user.id);
      back("hubspot=connected");
    } catch (err) {
      console.error("HubSpot connect failed:", err instanceof Error ? err.message : err);
      back("hubspot=failed");
    }
  });
  return router;
}
