// Calls from services/ai back into the API (5.11 search tool, 9.1 agent tools):
// a shared secret (INTERNAL_TOKEN) in the x-internal-token header.
import { timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";

export function internalOnly(token: string | undefined) {
  return (req: Request, res: Response, next: () => void) => {
    const given = Buffer.from(String(req.headers["x-internal-token"] ?? ""));
    const want = Buffer.from(token ?? "");
    if (!token || given.length !== want.length || !timingSafeEqual(given, want)) {
      res.status(401).json({ detail: "Unauthorized" });
      return;
    }
    next();
  };
}
