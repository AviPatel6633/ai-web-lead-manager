// The admin API behind the admin page. Every route needs
// `Authorization: Bearer <ADMIN_TOKEN>`; without ADMIN_TOKEN set it is switched off.
import { timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { UUID } from "../chat/routes.js";
import { listMessages } from "../chat/repository.js";
import { parseClientInput } from "../clients/input.js";
import {
  createClient,
  deleteClient,
  getClient,
  listClients,
  newSiteKey,
  updateClient,
} from "../clients/repository.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import {
  getLeadByConversation,
  LEAD_STATUSES,
  listAlerts,
  listLeads,
  setLeadStatus,
  type Lead,
} from "../leads/repository.js";

export interface AdminDeps {
  config: Config;
  db: Pool;
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Stop spreadsheet formula injection, then quote.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function leadsCsv(leads: Lead[]): string {
  const cols: (keyof Lead)[] = ["createdAt", "status", "score", "intent", "name", "email", "phone", "company",
    "need", "budget", "timeline", "location", "summary", "pageUrl", "conversationId"];
  return [cols.join(","), ...leads.map((l) => cols.map((c) => csvCell(l[c])).join(","))].join("\r\n") + "\r\n";
}

export function adminRouter({ config, db }: AdminDeps): Router {
  const router = Router();

  router.use("/admin", (req: Request, res: Response, next: NextFunction) => {
    if (!config.adminToken) {
      res.status(503).json({ detail: "Admin is switched off: set ADMIN_TOKEN in apps/api/.env" });
      return;
    }
    const header = req.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token || !sameToken(token, config.adminToken)) {
      res.status(401).json({ detail: "Wrong admin token" });
      return;
    }
    res.set("cache-control", "no-store");
    next();
  });

  const fail = (res: Response, err: unknown) => {
    console.error("Admin database error:", err);
    res.status(503).json({ detail: "Database unavailable" });
  };

  router.get("/admin/clients", async (_req, res) => {
    try {
      res.json({ clients: await listClients(db) });
    } catch (err) {
      fail(res, err);
    }
  });

  router.post("/admin/clients", async (req, res) => {
    const parsed = parseClientInput(req.body, null, newSiteKey);
    if ("error" in parsed) {
      res.status(422).json({ detail: parsed.error });
      return;
    }
    try {
      res.status(201).json({ client: await createClient(db, parsed.input) });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        res.status(409).json({ detail: "That site key is taken" });
        return;
      }
      fail(res, err);
    }
  });

  router.get("/admin/clients/:id", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Client not found" });
    try {
      const client = await getClient(db, req.params.id);
      if (!client) return void res.status(404).json({ detail: "Client not found" });
      res.json({ client });
    } catch (err) {
      fail(res, err);
    }
  });

  router.put("/admin/clients/:id", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Client not found" });
    try {
      const existing = await getClient(db, req.params.id);
      if (!existing) return void res.status(404).json({ detail: "Client not found" });
      const parsed = parseClientInput(req.body, existing, newSiteKey);
      if ("error" in parsed) return void res.status(422).json({ detail: parsed.error });
      res.json({ client: await updateClient(db, existing.id, parsed.input) });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        res.status(409).json({ detail: "That site key is taken" });
        return;
      }
      fail(res, err);
    }
  });

  // Deletes the client and, by cascade, all its chats, leads and alerts.
  router.delete("/admin/clients/:id", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Client not found" });
    try {
      const gone = await deleteClient(db, req.params.id);
      res.status(gone ? 204 : 404).end();
    } catch (err) {
      fail(res, err);
    }
  });

  router.get("/admin/clients/:id/leads", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Client not found" });
    try {
      const leads = await listLeads(db, req.params.id);
      if (req.query.format === "csv") {
        res.set({ "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="leads.csv"' });
        res.send(leadsCsv(leads));
        return;
      }
      res.json({ leads });
    } catch (err) {
      fail(res, err);
    }
  });

  router.patch("/admin/leads/:id", async (req, res) => {
    const status = (req.body as Record<string, unknown> | undefined)?.status;
    if (!/^\d+$/.test(req.params.id)) return void res.status(404).json({ detail: "Lead not found" });
    if (typeof status !== "string" || !(LEAD_STATUSES as readonly string[]).includes(status)) {
      res.status(422).json({ detail: `status must be one of ${LEAD_STATUSES.join(", ")}` });
      return;
    }
    try {
      const lead = await setLeadStatus(db, req.params.id, status as Lead["status"]);
      if (!lead) return void res.status(404).json({ detail: "Lead not found" });
      res.json({ lead });
    } catch (err) {
      fail(res, err);
    }
  });

  router.get("/admin/clients/:id/conversations", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Client not found" });
    try {
      const rows = await db.query(
        `select c.id, c.created_at as "createdAt", c.updated_at as "updatedAt", c.page_url as "pageUrl",
           (select count(*)::int from messages m where m.conversation_id = c.id) as "messageCount",
           (select content from messages m where m.conversation_id = c.id and m.role = 'user' order by id limit 1)
             as "firstMessage",
           coalesce((select sum(cost_usd)::float8 from llm_calls l where l.conversation_id = c.id), 0) as "costUsd",
           l.score as "leadScore", l.name as "leadName"
         from conversations c left join leads l on l.conversation_id = c.id
         where c.client_id = $1
         order by c.updated_at desc
         limit 200`,
        [req.params.id],
      );
      res.json({ conversations: rows.rows });
    } catch (err) {
      fail(res, err);
    }
  });

  router.get("/admin/conversations/:id", async (req, res) => {
    const id = req.params.id;
    if (!UUID.test(id)) return void res.status(404).json({ detail: "Conversation not found" });
    try {
      const conv = await db.query<{ client_id: string | null; page_url: string | null; summary: string }>(
        "select client_id, page_url, summary from conversations where id = $1",
        [id],
      );
      const row = conv.rows[0];
      if (!row) return void res.status(404).json({ detail: "Conversation not found" });
      const messages = await listMessages(db, id, row.client_id);
      const lead = await getLeadByConversation(db, id);
      const calls = await db.query(
        `select task, model, input_tokens as "inputTokens", output_tokens as "outputTokens",
           cost_usd::float8 as "costUsd", latency_ms as "latencyMs", created_at as "createdAt"
         from llm_calls where conversation_id = $1 order by id`,
        [id],
      );
      res.json({
        conversationId: id,
        clientId: row.client_id,
        pageUrl: row.page_url,
        summary: row.summary,
        messages,
        lead,
        alerts: lead ? await listAlerts(db, lead.id) : [],
        calls: calls.rows,
      });
    } catch (err) {
      fail(res, err);
    }
  });

  // Delete one chat (test data, or a visitor asking to be forgotten).
  router.delete("/admin/conversations/:id", async (req, res) => {
    if (!UUID.test(req.params.id)) return void res.status(404).json({ detail: "Conversation not found" });
    try {
      const r = await db.query("delete from conversations where id = $1", [req.params.id]);
      res.status(r.rowCount === 1 ? 204 : 404).end();
    } catch (err) {
      fail(res, err);
    }
  });

  return router;
}
