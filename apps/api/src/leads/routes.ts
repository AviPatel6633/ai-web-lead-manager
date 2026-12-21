// Lead endpoints (Phase 4). The dashboard (Phase 7/8) replaces the admin token
// with sign-in and tenant checks.
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { requireAdmin } from "../http/adminAuth.js";
import { queueOf, type JobQueue } from "../jobs/jobQueue.js";
import { listLeads } from "./repository.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function leadsRouter(deps: { config: Config; db: Pool; queue?: JobQueue }): Router {
  const { config, db } = deps;
  const router = Router();

  router.get("/leads", requireAdmin(config.adminToken), async (req: Request, res: Response) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    try {
      res.json({ leads: await listLeads(db, limit) });
    } catch (err) {
      console.error("Database error listing leads:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });

  // The page ends a chat (visitor closed it, or said goodbye): extract now
  // instead of waiting for the idle timeout. Knowing the id is the key (D2).
  router.post("/conversations/:id/end", async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (!UUID.test(id)) {
      res.status(404).json({ detail: "Conversation not found" });
      return;
    }
    try {
      const ended = await db.query(
        "update conversations set status = 'ended', ended_at = now() where id = $1 returning id",
        [id],
      );
      if (ended.rowCount === 0) {
        res.status(404).json({ detail: "Conversation not found" });
        return;
      }
      await queueOf(deps).enqueue("extract_lead", { conversationId: id }, { dedupeKey: id });
      res.status(202).json({ conversationId: id, status: "ended" });
    } catch (err) {
      console.error("Database error ending a conversation:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  });

  return router;
}
