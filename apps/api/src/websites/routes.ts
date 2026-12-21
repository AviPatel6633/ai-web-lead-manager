// Managing websites (6.2): internal, behind ADMIN_TOKEN until sign-in (Phase 7).
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { requireAdmin } from "../http/adminAuth.js";
import { cleanOrigins, cleanSettings, createWebsite, listWebsites, updateWebsite } from "./repository.js";

export function websitesRouter({ config, db }: { config: Config; db: Pool }): Router {
  const router = Router();
  router.use("/websites", requireAdmin(config.adminToken));

  router.get("/websites", async (_req: Request, res: Response) => {
    res.json({ websites: await listWebsites(db) });
  });

  router.post("/websites", async (req: Request, res: Response) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : "";
    const origins = cleanOrigins(req.body?.allowedOrigins ?? []);
    if (!name || origins === null) {
      res.status(422).json({ detail: "name is required; allowedOrigins must be http(s) URLs" });
      return;
    }
    const website = await createWebsite(db, {
      name,
      allowedOrigins: origins,
      settings: cleanSettings(req.body?.settings),
      isDemo: req.body?.isDemo === true,
      orgId: typeof req.body?.orgId === "string" && /^[0-9a-f-]{36}$/i.test(req.body.orgId) ? req.body.orgId : null,
    });
    res.status(201).json(website);
  });

  router.patch("/websites/:id", async (req: Request, res: Response) => {
    const origins = req.body?.allowedOrigins === undefined ? undefined : cleanOrigins(req.body.allowedOrigins);
    if (origins === null) {
      res.status(422).json({ detail: "allowedOrigins must be http(s) URLs" });
      return;
    }
    const updated = await updateWebsite(db, String(req.params.id), {
      name: typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 120) : undefined,
      allowedOrigins: origins,
      settings: req.body?.settings === undefined ? undefined : cleanSettings(req.body.settings),
      active: typeof req.body?.active === "boolean" ? req.body.active : undefined,
    });
    if (!updated) {
      res.status(404).json({ detail: "Website not found" });
      return;
    }
    res.json(updated);
  });

  return router;
}
