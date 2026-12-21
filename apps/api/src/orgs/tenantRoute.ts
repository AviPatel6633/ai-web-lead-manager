import type { NextFunction, Request, Response } from "express";
import { signedIn } from "../auth/middleware.js";
import type { Pool, PoolClient } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";

// Wraps a handler: runs it inside the caller's organization, and turns a
// database failure into a 503 instead of a crash.
type TenantHandler = (req: Request, res: Response, client: PoolClient, orgId: string) => Promise<void>;
export function tenant(db: Pool, handler: TenantHandler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const orgId = signedIn(res).org!.id;
    try {
      await withTenant(db, orgId, (client) => handler(req, res, client, orgId));
    } catch (err) {
      if (res.headersSent) return next(err);
      console.error("Dashboard request failed:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  };
}
