// Internal endpoints need `Authorization: Bearer <ADMIN_TOKEN>` until sign-in
// (Phase 7). No token configured = the endpoints answer 404, as if absent.
import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export function requireAdmin(token: string | undefined) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!token) {
      res.status(404).json({ detail: "Not found" });
      return;
    }
    const given = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const a = Buffer.from(given);
    const b = Buffer.from(token);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      res.status(401).json({ detail: "Unauthorized" });
      return;
    }
    next();
  };
}
