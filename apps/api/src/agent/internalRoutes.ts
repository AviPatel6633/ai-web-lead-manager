// The assistant's tools (9.1), called by services/ai with the internal token
// and the organization in x-org-id. Every query runs under row-level security
// for that organization, so a tool can't reach another business's leads.
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import { likePattern } from "../db/like.js";
import type { Pool, PoolClient } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";
import { internalOnly } from "../http/internalAuth.js";
import { holdUntilCommit } from "../orgs/tenantRoute.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ["new", "contacted", "won", "lost"];

type Handler = (req: Request, res: Response, client: PoolClient) => Promise<void>;

export function agentInternalRouter({ config, db }: { config: Config; db: Pool }): Router {
  const router = Router();
  router.use("/internal/agent", internalOnly(config.internalToken));

  const scoped = (handler: Handler) => async (req: Request, res: Response) => {
    const orgId = String(req.headers["x-org-id"] ?? "");
    if (!UUID.test(orgId)) {
      res.status(422).json({ detail: "x-org-id must be an organization id" });
      return;
    }
    const answer = holdUntilCommit(res);
    try {
      await withTenant(db, orgId, (client) => handler(req, res, client));
      answer.release();
    } catch (err) {
      answer.drop();
      console.error("Agent tool failed:", err);
      if (!res.headersSent) res.status(503).json({ detail: "Database unavailable" });
    }
  };

  router.post("/internal/agent/leads/search", scoped(async (req, res, client) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const where: string[] = [];
    const args: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      args.push(v);
      where.push(sql.replaceAll("?", `$${args.length}`));
    };
    if (typeof b.status === "string" && STATUSES.includes(b.status)) add("l.status = ?", b.status);
    if (Number.isInteger(b.min_score)) add("l.score >= ?", b.min_score);
    if (typeof b.since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.since)) add("l.created_at >= ?::date", b.since);
    if (typeof b.query === "string" && b.query.trim()) {
      add("(l.name ilike ? or l.company ilike ? or l.email ilike ? or l.need ilike ?)", likePattern(b.query));
    }
    args.push(Math.min(Math.max(Number(b.limit) || 10, 1), 25));
    const rows = await client.query(
      `select l.id, l.conversation_id, l.name, l.company, l.email, l.need, l.budget, l.timeline, l.score, l.status,
              to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at
       from leads l ${where.length ? `where ${where.join(" and ")}` : ""}
       order by l.created_at desc limit $${args.length}`,
      args,
    );
    res.json({ leads: rows.rows });
  }));

  router.get("/internal/agent/conversations/:id", scoped(async (req, res, client) => {
    const id = String(req.params.id);
    const rows = UUID.test(id)
      ? await client.query<{ role: string; content: string }>(
          "select role, left(content, 2000) as content from messages where conversation_id = $1 order by id limit 60",
          [id],
        )
      : { rows: [] };
    if (!rows.rows.length) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    res.json({ conversation_id: id, messages: rows.rows });
  }));

  // propose_email: a draft that waits for a person (9.3). Nothing is sent here.
  router.post("/internal/agent/actions", scoped(async (req, res, client) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const leadId = String(b.lead_id ?? "");
    const subject = typeof b.subject === "string" ? b.subject.trim().slice(0, 150) : "";
    const body = typeof b.body === "string" ? b.body.trim().slice(0, 4000) : "";
    if (!UUID.test(leadId) || subject.length < 3 || body.length < 20) {
      res.status(422).json({ detail: "lead_id, a subject and a body are needed" });
      return;
    }
    const lead = (await client.query<{ email: string | null }>("select email from leads where id = $1", [leadId])).rows[0];
    if (!lead) {
      res.status(404).json({ detail: "Lead not found" });
      return;
    }
    if (!lead.email) {
      res.status(422).json({ detail: "This lead has no email address" });
      return;
    }
    const runId = typeof b.run_id === "string" && UUID.test(b.run_id) ? b.run_id : null;
    const row = await client.query<{ id: string }>(
      "insert into agent_actions (run_id, lead_id, kind, payload) values ($1, $2, 'send_email', $3) returning id",
      [runId, leadId, JSON.stringify({ to: lead.email, subject, body })],
    );
    res.status(201).json({ action_id: row.rows[0]!.id, status: "pending", to: lead.email });
  }));

  return router;
}
