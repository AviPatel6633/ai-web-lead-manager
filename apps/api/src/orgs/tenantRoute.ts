import type { NextFunction, Request, Response } from "express";
import { signedIn } from "../auth/middleware.js";
import type { Pool, PoolClient } from "../db/pool.js";
import { withTenant } from "../db/tenant.js";

// Holds back the end of a response until the transaction has committed.
// A handler that answers inside withTenant would otherwise reach the browser
// before COMMIT: the next request (on another connection) could still read
// the old rows, and a failed COMMIT would follow a success the browser
// already saw. res.json, res.send, res.redirect and res.status().end() all
// finish with res.end, so holding that one is enough.
export function holdUntilCommit(res: Response): { release(): void; drop(): void } {
  const end = res.end.bind(res) as (...args: unknown[]) => Response;
  let held: unknown[] | null = null;
  res.end = ((...args: unknown[]) => {
    held = args;
    return res;
  }) as Response["end"];
  const restore = () => {
    res.end = end as Response["end"];
  };
  return {
    release() {
      restore();
      if (held) end(...held);
    },
    drop() {
      restore();
      held = null;
    },
  };
}

// Wraps a handler: runs it inside the caller's organization, sends its answer
// only after the transaction commits, and turns a database failure into a 503
// instead of a crash.
type TenantHandler = (req: Request, res: Response, client: PoolClient, orgId: string) => Promise<void>;
export function tenant(db: Pool, handler: TenantHandler) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const orgId = signedIn(res).org!.id;
    const answer = holdUntilCommit(res);
    try {
      await withTenant(db, orgId, (client) => handler(req, res, client, orgId));
      answer.release();
    } catch (err) {
      answer.drop();
      if (res.headersSent) return next(err);
      console.error("Dashboard request failed:", err);
      res.status(503).json({ detail: "Database unavailable" });
    }
  };
}
