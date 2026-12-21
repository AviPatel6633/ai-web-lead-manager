// Phase 8 on the dashboard API: leads (8.1), the conversation viewer (8.2),
// analytics and cost per qualified lead (8.3, 8.5), feedback (8.6) and A/B
// tests (8.7). Mounted by dashboardRouter, so every route is signed in and runs
// under row-level security.
import type { Router } from "express";
import type { Pool } from "../db/pool.js";
import { likePattern } from "../db/like.js";
import { requireRole, signedIn } from "../auth/middleware.js";
import { dailyStats, funnel, modelStats, websiteStats, QUALIFIED_SCORE } from "../analytics/queries.js";
import { readResult } from "../analytics/abtest.js";
import { featureOn } from "./features.js";
import { tenant } from "./tenantRoute.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ["new", "contacted", "won", "lost"];
export const LEAD_FIELDS = ["name", "company", "email", "phone", "need", "budget", "timeline"] as const;
// Chat prompt versions services/ai knows (app/prompts.py CHAT_PROMPTS).
export const CHAT_PROMPT_VERSIONS = ["chat@v3", "chat@v3-contact-first"];

function days(v: unknown): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : 30;
}

export function addLeadRoutes(router: Router, db: Pool): void {
  const viewer = requireRole("viewer");
  const member = requireRole("member");

  // --- 8.1 Lead list with filters ---
  router.get("/leads", viewer, tenant(db, async (req, res, client) => {
    const q = req.query;
    const where: string[] = [];
    const args: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      args.push(value);
      where.push(sql.replaceAll("?", `$${args.length}`));
    };
    if (typeof q.status === "string" && STATUSES.includes(q.status)) add("l.status = ?", q.status);
    if (q.minScore !== undefined && Number.isFinite(Number(q.minScore))) add("l.score >= ?", Number(q.minScore));
    if (q.qualified === "true") add("l.score >= ?", QUALIFIED_SCORE);
    if (typeof q.websiteId === "string" && UUID.test(q.websiteId)) add("c.website_id = ?", q.websiteId);
    if (q.feedback === "good" || q.feedback === "bad") add("l.feedback = ?", q.feedback);
    if (q.feedback === "none") where.push("l.feedback is null");
    if (typeof q.q === "string" && q.q.trim()) {
      add("(l.name ilike ? or l.company ilike ? or l.email ilike ? or l.need ilike ?)", likePattern(q.q));
    }
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const offset = Math.max(Number(q.offset) || 0, 0);
    args.push(limit, offset);
    const rows = await client.query(
      `select l.id, l.conversation_id, l.name, l.company, l.email, l.phone, l.need, l.budget, l.timeline,
              l.intent, l.score, l.summary, l.status, l.feedback, l.created_at, l.updated_at,
              c.page_url, w.name as website, count(*) over () as total
       from leads l
       join conversations c on c.id = l.conversation_id
       left join websites w on w.id = c.website_id
       ${where.length ? `where ${where.join(" and ")}` : ""}
       order by l.created_at desc
       limit $${args.length - 1} offset $${args.length}`,
      args,
    );
    res.json({
      leads: rows.rows.map(({ total: _t, ...r }) => r),
      total: rows.rows[0] ? Number(rows.rows[0].total) : 0,
    });
  }));

  // Status, notes, and the team's verdict with corrections (8.6).
  router.patch("/leads/:id", member, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Lead not found" });
      return;
    }
    if (b.status !== undefined && !STATUSES.includes(String(b.status))) {
      res.status(422).json({ detail: "status must be new, contacted, won or lost" });
      return;
    }
    if (b.feedback !== undefined && b.feedback !== null && !["good", "bad"].includes(String(b.feedback))) {
      res.status(422).json({ detail: "feedback must be good, bad or null" });
      return;
    }
    let corrections: Record<string, string | null> | null = null;
    if (b.corrections !== undefined) {
      corrections = {};
      for (const [k, v] of Object.entries((b.corrections ?? {}) as Record<string, unknown>)) {
        if ((LEAD_FIELDS as readonly string[]).includes(k) && (v === null || typeof v === "string")) {
          corrections[k] = v === null ? null : v.trim().slice(0, 500) || null;
        }
      }
    }
    const feedbackGiven = b.feedback !== undefined;
    const row = await client.query(
      `update leads set
         status = coalesce($2, status),
         notes = coalesce($3, notes),
         feedback = case when $4 then $5 else feedback end,
         corrections = coalesce($6, corrections),
         feedback_note = coalesce($7, feedback_note),
         feedback_by = case when $4 or $6::jsonb is not null then $8::uuid else feedback_by end,
         feedback_at = case when $4 or $6::jsonb is not null then now() else feedback_at end,
         updated_at = now()
       where id = $1
       returning id, status, notes, feedback, corrections, feedback_note`,
      [
        id,
        b.status ?? null,
        typeof b.notes === "string" ? b.notes.slice(0, 5000) : null,
        feedbackGiven,
        feedbackGiven ? (b.feedback ?? null) : null,
        corrections ? JSON.stringify(corrections) : null,
        typeof b.feedbackNote === "string" ? b.feedbackNote.slice(0, 1000) : null,
        signedIn(res).user.id,
      ],
    );
    if (!row.rows[0]) {
      res.status(404).json({ detail: "Lead not found" });
      return;
    }
    res.json(row.rows[0]);
  }));

  // --- 8.2 Conversation viewer: transcript, lead, sources, files, flags, cost ---
  router.get("/conversations/:id", viewer, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    const conv = await client.query(
      `select c.id, c.status, c.page_url, c.created_at, c.ended_at, c.variant, w.name as website
       from conversations c left join websites w on w.id = c.website_id where c.id = $1`,
      [id],
    );
    if (!conv.rows[0]) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    // One client runs one query at a time, so these go in sequence.
    const q = <T,>(sql: string, args: unknown[]) => client.query(sql, args) as unknown as Promise<{ rows: T[] }>;
    const messages = await q<any>(
        "select id::text, role, content, citations, created_at from messages where conversation_id = $1 order by id",
      [id],
    );
    const lead = await q<any>("select * from leads where conversation_id = $1", [id]);
    const attachments = await q<any>("select id, filename, media_type, created_at from attachments where conversation_id = $1 order by created_at", [id]);
    const safety = await q<any>("select kind, detail, created_at from safety_events where conversation_id = $1 order by created_at", [id]);
    const calls = await q<any>(
      `select task, model, provider, input_tokens, output_tokens, cost_usd::float, latency_ms, prompt_version, trace_id, created_at
       from llm_calls where conversation_id = $1 order by created_at`,
      [id],
    );
    // The documents each reply cited, for the "sources" panel.
    const cited = [...new Set(messages.rows.flatMap((m) => (Array.isArray(m.citations) ? m.citations : [])))]
      .filter((c) => /^\d+$/.test(String(c)));
    const sources = cited.length
      ? (await client.query(
          `select k.id::text, d.title, d.filename, k.heading, left(k.content, 400) as excerpt
           from chunks k join documents d on d.id = k.document_id where k.id = any($1::bigint[])`,
          [cited],
        )).rows
      : [];
    res.json({
      conversation: conv.rows[0],
      messages: messages.rows,
      lead: lead.rows[0] ?? null,
      sources,
      attachments: attachments.rows,
      safety: safety.rows,
      calls: calls.rows,
      costUsd: calls.rows.reduce((s, c) => s + Number(c.cost_usd), 0),
    });
  }));

  // --- 8.3, 8.5 Analytics ---
  router.get("/analytics", viewer, tenant(db, async (req, res, client) => {
    const d = days(req.query.days);
    const websiteId = typeof req.query.websiteId === "string" && UUID.test(req.query.websiteId) ? req.query.websiteId : null;
    const [websites, daily, models, steps] = [
      await websiteStats(client, d),
      await dailyStats(client, d, websiteId),
      await modelStats(client, d),
      await funnel(client, d),
    ];
    res.json({ days: d, qualifiedScore: QUALIFIED_SCORE, websites, daily, models, funnel: steps });
  }));

  // --- 8.7 A/B tests ---
  const abTests = (_req: unknown, res: import("express").Response, next: () => void) => {
    if (!featureOn(signedIn(res).org!.features, "abTests")) {
      res.status(403).json({ detail: "A/B tests are not switched on for your organization", code: "feature_off" });
      return;
    }
    next();
  };

  router.get("/experiments", viewer, abTests, tenant(db, async (_req, res, client) => {
    const rows = await client.query(
      `select e.*,
         count(c.id) filter (where c.variant = 'A')::int as a_conversations,
         count(l.id) filter (where c.variant = 'A' and l.score >= $1)::int as a_qualified,
         count(c.id) filter (where c.variant = 'B')::int as b_conversations,
         count(l.id) filter (where c.variant = 'B' and l.score >= $1)::int as b_qualified
       from experiments e
       left join conversations c on c.experiment_id = e.id
       left join leads l on l.conversation_id = c.id
       group by e.id order by e.created_at desc`,
      [QUALIFIED_SCORE],
    );
    res.json({
      promptVersions: CHAT_PROMPT_VERSIONS,
      experiments: rows.rows.map((e) => ({
        id: e.id, name: e.name, variant_a: e.variant_a, variant_b: e.variant_b, split: Number(e.split),
        status: e.status, started_at: e.started_at, stopped_at: e.stopped_at,
        result: readResult(
          { conversations: e.a_conversations, qualified: e.a_qualified },
          { conversations: e.b_conversations, qualified: e.b_qualified },
        ),
      })),
    });
  }));

  router.post("/experiments", requireRole("admin"), abTests, tenant(db, async (req, res, client) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const name = typeof b.name === "string" ? b.name.trim().slice(0, 120) : "";
    const split = b.split === undefined ? 0.5 : Number(b.split);
    if (!name || !CHAT_PROMPT_VERSIONS.includes(String(b.variantA)) || !CHAT_PROMPT_VERSIONS.includes(String(b.variantB))
      || b.variantA === b.variantB || !(split > 0 && split < 1)) {
      res.status(422).json({ detail: `name, two different prompt versions (${CHAT_PROMPT_VERSIONS.join(", ")}) and a split between 0 and 1 are needed` });
      return;
    }
    const running = await client.query("select 1 from experiments where status = 'running'");
    if (running.rowCount) {
      res.status(409).json({ detail: "Stop the running test before starting another" });
      return;
    }
    const row = await client.query(
      "insert into experiments (name, variant_a, variant_b, split) values ($1, $2, $3, $4) returning *",
      [name, b.variantA, b.variantB, split],
    );
    res.status(201).json(row.rows[0]);
  }));

  router.post("/experiments/:id/stop", requireRole("admin"), abTests, tenant(db, async (req, res, client) => {
    const id = String(req.params.id);
    const r = UUID.test(id)
      ? await client.query("update experiments set status = 'stopped', stopped_at = now() where id = $1 and status = 'running'", [id])
      : { rowCount: 0 };
    res.status(r.rowCount ? 204 : 404).end();
  }));
}
