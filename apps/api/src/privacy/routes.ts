// 11.8 Privacy in the dashboard: erase one chat, erase everything about one
// person (by the email they gave), see the retention period and past erasures.
import type { Router } from "express";
import { requireRole, signedIn } from "../auth/middleware.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";
import { cleanEmail } from "../orgs/invites.js";
import { tenant } from "../orgs/tenantRoute.js";
import { conversationsOfEmail, deleteFiles, eraseConversations, recordErasure } from "./erase.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function addPrivacyRoutes(router: Router, deps: { config: Config; db: Pool }): void {
  const { config, db } = deps;
  const viewer = requireRole("viewer");
  const admin = requireRole("admin");

  router.get("/privacy", viewer, tenant(db, async (_req, res, client) => {
    const org = await client.query<{ days: number | null }>("select (settings->>'retentionDays')::int as days from organizations");
    const erasures = await client.query(
      `select reason, conversations, leads, files, created_at from erasures order by created_at desc limit 20`,
    );
    res.json({
      retentionDays: org.rows[0]?.days ?? null,
      defaultRetentionDays: config.dataRetentionDays ?? 365,
      erasures: erasures.rows,
    });
  }));

  // Erase one chat and its lead (the conversation viewer's Delete button).
  router.delete("/conversations/:id", admin, async (req, res) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    const auth = signedIn(res);
    try {
      const erased = await withTenant(db, auth.org!.id, async (client) => {
        const result = await eraseConversations(client, [id]); // RLS: only this business's chat
        if (result.conversations > 0) {
          await recordErasure(client, { orgId: auth.org!.id, reason: "conversation", erased: result, files: result.files.length, by: auth.user.id });
        }
        return result;
      });
      if (erased.conversations === 0) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      await deleteFiles(erased.files);
      res.json({ conversations: erased.conversations, leads: erased.leads });
    } catch (err) {
      console.error("Erasing a conversation failed:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });

  // Erase everything about one person. Without confirm: true it only counts.
  router.post("/privacy/erase", admin, async (req, res) => {
    const email = cleanEmail(req.body?.email);
    if (!email) {
      res.status(422).json({ detail: "A valid email is required" });
      return;
    }
    const auth = signedIn(res);
    const confirm = req.body?.confirm === true;
    try {
      const out = await withTenant(db, auth.org!.id, async (client) => {
        const ids = await conversationsOfEmail(client, email);
        if (!confirm) {
          const leads = await client.query<{ n: number }>("select count(*)::int as n from leads where conversation_id = any($1::uuid[])", [ids]);
          return { preview: true, conversations: ids.length, leads: leads.rows[0]!.n, files: [] as string[] };
        }
        const erased = await eraseConversations(client, ids);
        await recordErasure(client, { orgId: auth.org!.id, reason: "request", email, erased, files: erased.files.length, by: auth.user.id });
        return { preview: false, conversations: erased.conversations, leads: erased.leads, files: erased.files };
      });
      if (!out.preview) await deleteFiles(out.files);
      res.json({ preview: out.preview, conversations: out.conversations, leads: out.leads });
    } catch (err) {
      console.error("Erasing a person's data failed:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });
}
