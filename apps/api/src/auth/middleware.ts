// Who is asking (7.1, 7.7). Every dashboard and super-admin route goes through
// these: signed in, in an organization, with a high enough role.
import type { NextFunction, Request, Response } from "express";
import type { Pool } from "../db/pool.js";
import { ROLE_RANK, SESSION_COOKIE, parseCookies, sessionFromToken, type Role, type SignedIn } from "./sessions.js";

export function signedIn(res: Response): SignedIn {
  return res.locals.auth as SignedIn;
}

// CSRF (7.1): the cookie is SameSite=Lax, and every request that changes
// something must also carry this header. Another site can't add a custom
// header to a cross-site request without a CORS preflight, which these routes
// never allow.
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "lead-manager";

export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.get(CSRF_HEADER) !== CSRF_VALUE) {
    res.status(403).json({ detail: "Missing the X-Requested-With header" });
    return;
  }
  next();
}

export function requireUser(db: Pool) {
  return async (req: Request, res: Response, next: NextFunction) => {
    let auth: SignedIn | null = null;
    try {
      auth = await sessionFromToken(db, parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? "");
    } catch (err) {
      console.error("Database error loading a session:", err);
      res.status(503).json({ detail: "Database unavailable" });
      return;
    }
    if (!auth) {
      res.status(401).json({ detail: "Please sign in" });
      return;
    }
    res.locals.auth = auth;
    next();
  };
}

// Signed in, with an organization chosen, and at least this role in it.
export function requireRole(min: Role) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const auth = signedIn(res);
    if (!auth.org || !auth.role) {
      res.status(403).json({ detail: "Choose an organization first", code: "no_org" });
      return;
    }
    if (ROLE_RANK[auth.role] < ROLE_RANK[min]) {
      res.status(403).json({ detail: `This needs the ${min} role or higher`, code: "role" });
      return;
    }
    next();
  };
}

export function requireSuperAdmin(_req: Request, res: Response, next: NextFunction) {
  if (!signedIn(res).user.isSuperAdmin) {
    res.status(403).json({ detail: "Super-admins only" });
    return;
  }
  next();
}
