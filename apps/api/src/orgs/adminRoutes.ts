// The super-admin panel's API (7.8): /api/admin/*. For whoever runs the product:
// onboard organizations, set their limits and features, see every website.
// Runs as the owner role (no RLS), so it is only for users marked super-admin.
import { deleteFiles } from "../privacy/erase.js";
import { DEFAULT_ORG_ID } from "./constants.js";
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { csrfGuard, requireSuperAdmin, requireUser, signedIn } from "../auth/middleware.js";
import type { Role } from "../auth/sessions.js";
import { cleanOrigins, cleanSettings, createWebsite } from "../websites/repository.js";
import { allFeatures, cleanFeatures } from "./features.js";
import { cleanEmail, createInvite } from "./invites.js";
import { cleanBusinessSettings, getOrg } from "./repository.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{1,48}$/;

function limit(v: unknown, integer: boolean): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) return undefined;
  return n;
}

export function adminRouter({ config, db }: { config: Config; db: Pool }): Router {
  const router = Router();
  router.use(csrfGuard, requireUser(db), requireSuperAdmin);

  router.get("/orgs", async (_req: Request, res: Response) => {
    const rows = await db.query(
      `select o.id, o.name, o.slug, o.active, o.features, o.monthly_budget_usd, o.monthly_conversation_limit, o.created_at,
         (select count(*)::int from websites w where w.org_id = o.id) as websites,
         (select count(*)::int from memberships m where m.org_id = o.id) as members,
         (select coalesce(sum(cost_usd), 0)::float from llm_calls l
           where l.org_id = o.id and l.created_at >= date_trunc('month', now())) as month_cost_usd,
         (select count(*)::int from conversations c
           where c.org_id = o.id and c.created_at >= date_trunc('month', now())) as month_conversations
       from organizations o order by o.created_at`,
    );
    res.json({ organizations: rows.rows.map((o) => ({ ...o, features: allFeatures(o.features) })) });
  });

  // Onboarding: a new organization and an invite link for its first owner.
  router.post("/orgs", async (req: Request, res: Response) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const slug = typeof req.body?.slug === "string" ? req.body.slug.trim().toLowerCase() : "";
    const ownerEmail = cleanEmail(req.body?.ownerEmail);
    const budget = limit(req.body?.monthlyBudgetUsd, false);
    const conversations = limit(req.body?.monthlyConversationLimit, true);
    if (!name || !SLUG.test(slug) || !ownerEmail || budget === undefined && req.body?.monthlyBudgetUsd !== undefined) {
      res.status(422).json({ detail: "name, a slug (a-z, 0-9, -) and the owner's email are needed" });
      return;
    }
    const taken = await db.query("select 1 from organizations where slug = $1", [slug]);
    if (taken.rowCount) {
      res.status(409).json({ detail: "That slug is taken" });
      return;
    }
    const result = await withTransaction(db, async (client) => {
      const org = await client.query<{ id: string }>(
        `insert into organizations (name, slug, settings, features, monthly_budget_usd, monthly_conversation_limit)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [name, slug, JSON.stringify(cleanBusinessSettings(req.body?.settings)), JSON.stringify(cleanFeatures(req.body?.features)), budget ?? null, conversations ?? null],
      );
      const orgId = org.rows[0]!.id;
      const invite = await createInvite(client, {
        orgId, email: ownerEmail, role: "owner", invitedBy: signedIn(res).user.id, appUrl: config.appUrl ?? "",
      });
      return { id: orgId, invite };
    });
    res.status(201).json(result);
  });

  // 11.8: a business that stops using the product is deleted with everything it
  // had (cascade), and its files. The body must repeat the slug, as a check.
  router.delete("/orgs/:id", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const org = UUID.test(id) ? await getOrg(db, id) : null;
    if (!org) {
      res.status(404).json({ detail: "Organization not found" });
      return;
    }
    if (id === DEFAULT_ORG_ID) {
      res.status(409).json({ detail: "The Default organization can't be deleted" });
      return;
    }
    if (req.body?.confirm !== org.slug) {
      res.status(422).json({ detail: `Send {"confirm": "${org.slug}"} to delete this organization and all its data` });
      return;
    }
    const files = (await db.query<{ path: string }>(
      `select a.storage_path as path from attachments a join conversations c on c.id = a.conversation_id where c.org_id = $1
       union all select storage_path from documents where org_id = $1`,
      [id],
    )).rows.map((r) => r.path);
    await db.query("delete from organizations where id = $1", [id]);
    const deleted = await deleteFiles(files);
    console.log(`Organization ${org.slug} deleted with ${deleted} files`);
    res.status(204).end();
  });

  router.patch("/orgs/:id", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const org = UUID.test(id) ? await getOrg(db, id) : null;
    if (!org) {
      res.status(404).json({ detail: "Organization not found" });
      return;
    }
    const budget = limit(req.body?.monthlyBudgetUsd, false);
    const conversations = limit(req.body?.monthlyConversationLimit, true);
    const features = req.body?.features === undefined ? null : { ...org.features, ...cleanFeatures(req.body.features) };
    const row = await db.query(
      `update organizations set
         name = coalesce($2, name),
         active = coalesce($3, active),
         features = coalesce($4, features),
         monthly_budget_usd = case when $5 then $6::numeric else monthly_budget_usd end,
         monthly_conversation_limit = case when $7 then $8::integer else monthly_conversation_limit end,
         updated_at = now()
       where id = $1
       returning id, name, slug, active, features, monthly_budget_usd, monthly_conversation_limit`,
      [
        id,
        typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) || null : null,
        typeof req.body?.active === "boolean" ? req.body.active : null,
        features ? JSON.stringify(features) : null,
        budget !== undefined, budget ?? null,
        conversations !== undefined, conversations ?? null,
      ],
    );
    const o = row.rows[0];
    res.json({ ...o, features: allFeatures(o.features) });
  });

  router.post("/orgs/:id/invites", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const email = cleanEmail(req.body?.email);
    const role = String(req.body?.role ?? "owner") as Role;
    if (!UUID.test(id) || !(await getOrg(db, id))) {
      res.status(404).json({ detail: "Organization not found" });
      return;
    }
    if (!email || !["owner", "admin", "member", "viewer"].includes(role)) {
      res.status(422).json({ detail: "A valid email and role are needed" });
      return;
    }
    res.status(201).json(await createInvite(db, { orgId: id, email, role, invitedBy: signedIn(res).user.id, appUrl: config.appUrl ?? "" }));
  });

  router.get("/websites", async (_req: Request, res: Response) => {
    const rows = await db.query(
      `select w.id, w.name, w.site_key, w.active, w.is_demo, w.allowed_origins, w.created_at, o.name as org_name, o.id as org_id
       from websites w join organizations o on o.id = w.org_id order by w.created_at desc`,
    );
    res.json({ websites: rows.rows });
  });

  router.post("/orgs/:id/websites", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const origins = cleanOrigins(req.body?.allowedOrigins ?? []);
    if (!UUID.test(id) || !(await getOrg(db, id))) {
      res.status(404).json({ detail: "Organization not found" });
      return;
    }
    if (!name || origins === null) {
      res.status(422).json({ detail: "name is required; allowedOrigins must be http(s) URLs" });
      return;
    }
    res.status(201).json(await createWebsite(db, {
      name, allowedOrigins: origins, settings: cleanSettings(req.body?.settings), isDemo: req.body?.isDemo === true, orgId: id,
    }));
  });

  return router;
}
