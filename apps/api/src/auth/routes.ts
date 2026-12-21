// Sign-in routes (7.1): /api/auth/login, /logout, /me, /switch-org, and
// accepting an invite (set a password, join the organization).
import { Router, type Request, type Response } from "express";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { allFeatures } from "../orgs/features.js";
import type { Limiter } from "../security/rateLimit.js";
import { csrfGuard, requireUser, signedIn } from "./middleware.js";
import { hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { SESSION_COOKIE, createSession, endSession, hashToken, userOrganizations } from "./sessions.js";

// Compared against when the email is unknown, so a wrong email takes as long
// as a wrong password (no hint about which emails have accounts).
const DUMMY_HASH = "scrypt$32768$8$1$c2FsdHNhbHRzYWx0c2FsdA==$" + Buffer.alloc(64).toString("base64");

export interface AuthDeps {
  config: Config;
  db: Pool;
  limiter: Limiter;
}

export function sessionCookie(config: Config, token: string, maxAgeDays: number): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/api",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.round(maxAgeDays * 86_400)}`,
  ];
  if (config.cookieSecure) parts.push("Secure");
  return parts.join("; ");
}

export async function describeMe(db: Pool, res: Response) {
  const auth = signedIn(res);
  return {
    user: auth.user,
    org: auth.org ? { ...auth.org, features: allFeatures(auth.org.features) } : null,
    role: auth.role,
    organizations: await userOrganizations(db, auth.user.id),
  };
}

export function authRouter({ config, db, limiter }: AuthDeps): Router {
  const router = Router();
  router.use(csrfGuard);
  const days = config.sessionDays ?? 30;

  router.post("/login", async (req: Request, res: Response) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase().slice(0, 200);
    const password = String(req.body?.password ?? "");
    // Slow down guessing: per IP and per email address.
    const byIp = await limiter.hit(`login:ip:${req.ip}`, 20, 600);
    const byEmail = await limiter.hit(`login:email:${email}`, 8, 600);
    if (!byIp.allowed || !byEmail.allowed) {
      res.status(429).json({ detail: "Too many sign-in attempts. Please wait a few minutes." });
      return;
    }
    const found = await db.query<{ id: string; password_hash: string }>(
      "select id, password_hash from users where lower(email) = $1",
      [email],
    );
    const user = found.rows[0];
    const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
    if (!user || !ok) {
      res.status(401).json({ detail: "That email and password don't match" });
      return;
    }
    const orgs = await userOrganizations(db, user.id);
    const token = await createSession(db, user.id, orgs[0]?.id ?? null, days);
    await db.query("update users set last_login_at = now() where id = $1", [user.id]);
    res.setHeader("set-cookie", sessionCookie(config, token, days));
    res.status(204).end();
  });

  router.post("/logout", requireUser(db), async (_req: Request, res: Response) => {
    await endSession(db, signedIn(res).sessionId);
    res.setHeader("set-cookie", sessionCookie(config, "", 0));
    res.status(204).end();
  });

  // 11.7: change your own password. Needs the current one; signs out every
  // other session of this user (a stolen session stops working).
  router.post("/password", requireUser(db), async (req: Request, res: Response) => {
    const auth = signedIn(res);
    const current = String(req.body?.current ?? "");
    const next = String(req.body?.next ?? "");
    const tries = await limiter.hit(`password:${auth.user.id}`, 5, 600);
    if (!tries.allowed) {
      res.status(429).json({ detail: "Too many tries, please wait a few minutes" });
      return;
    }
    const row = await db.query<{ password_hash: string }>("select password_hash from users where id = $1", [auth.user.id]);
    if (!row.rows[0] || !(await verifyPassword(current, row.rows[0].password_hash))) {
      res.status(403).json({ detail: "The current password is wrong" });
      return;
    }
    const problem = passwordProblem(next, auth.user.email);
    if (problem) {
      res.status(422).json({ detail: problem });
      return;
    }
    await db.query("update users set password_hash = $2 where id = $1", [auth.user.id, await hashPassword(next)]);
    await db.query("delete from sessions where user_id = $1 and id <> $2", [auth.user.id, auth.sessionId]);
    res.status(204).end();
  });

  router.get("/me", requireUser(db), async (_req: Request, res: Response) => {
    res.json(await describeMe(db, res));
  });

  router.post("/switch-org", requireUser(db), async (req: Request, res: Response) => {
    const auth = signedIn(res);
    const orgId = String(req.body?.orgId ?? "");
    const member = (await userOrganizations(db, auth.user.id)).some((o) => o.id === orgId);
    if (!member) {
      res.status(404).json({ detail: "Organization not found" });
      return;
    }
    await db.query("update sessions set org_id = $1 where id = $2", [orgId, auth.sessionId]);
    res.status(204).end();
  });

  // The invite page shows who is invited where, before they set a password.
  router.get("/invites/:token", async (req: Request, res: Response) => {
    const invite = await openInvite(db, String(req.params.token));
    if (!invite) {
      res.status(404).json({ detail: "This invite link is not valid any more" });
      return;
    }
    res.json({ email: invite.email, orgName: invite.org_name, role: invite.role, hasAccount: invite.user_id !== null });
  });

  router.post("/invites/:token/accept", async (req: Request, res: Response) => {
    const invite = await openInvite(db, String(req.params.token));
    if (!invite) {
      res.status(404).json({ detail: "This invite link is not valid any more" });
      return;
    }
    const password = String(req.body?.password ?? "");
    const name = String(req.body?.name ?? "").trim().slice(0, 100);
    let userId = invite.user_id;
    if (userId) {
      // An existing account joins with its own password.
      const row = await db.query<{ password_hash: string }>("select password_hash from users where id = $1", [userId]);
      if (!(await verifyPassword(password, row.rows[0]!.password_hash))) {
        res.status(401).json({ detail: "That password doesn't match your account" });
        return;
      }
    } else {
      const problem = passwordProblem(password, invite.email);
      if (problem) {
        res.status(422).json({ detail: problem });
        return;
      }
    }
    const hash = userId ? null : await hashPassword(password);
    userId = await withTransaction(db, async (client) => {
      let id = userId;
      if (!id) {
        const made = await client.query<{ id: string }>(
          "insert into users (email, name, password_hash) values ($1, $2, $3) returning id",
          [invite.email, name, hash],
        );
        id = made.rows[0]!.id;
      }
      await client.query(
        `insert into memberships (org_id, user_id, role) values ($1, $2, $3)
         on conflict (org_id, user_id) do update set role = excluded.role`,
        [invite.org_id, id, invite.role],
      );
      await client.query("update invites set accepted_at = now() where id = $1", [invite.id]);
      return id;
    });
    const token = await createSession(db, userId, invite.org_id, days);
    res.setHeader("set-cookie", sessionCookie(config, token, days));
    res.status(201).json({ orgId: invite.org_id });
  });

  return router;
}

async function openInvite(db: Pool, token: string) {
  if (!token || token.length > 100) return null;
  const res = await db.query<{
    id: string; org_id: string; email: string; role: string; org_name: string; user_id: string | null;
  }>(
    `select i.id, i.org_id, i.email, i.role, o.name as org_name, u.id as user_id
     from invites i join organizations o on o.id = i.org_id
     left join users u on lower(u.email) = lower(i.email)
     where i.token_hash = $1 and i.accepted_at is null and i.expires_at > now() and o.active`,
    [hashToken(token)],
  );
  return res.rows[0] ?? null;
}
