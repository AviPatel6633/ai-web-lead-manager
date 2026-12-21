// Sign-in sessions (7.1). The browser holds a random token in an HttpOnly cookie;
// the database holds only its SHA-256, so a leaked table can't be replayed.
import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../db/pool.js";

export const SESSION_COOKIE = "lm_session";
export type Role = "owner" | "admin" | "member" | "viewer";
export const ROLE_RANK: Record<Role, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface SignedIn {
  sessionId: string;
  user: { id: string; email: string; name: string; isSuperAdmin: boolean };
  // The organization the dashboard shows, with the user's role there.
  org: { id: string; name: string; slug: string; features: Record<string, boolean> } | null;
  role: Role | null;
}

export async function createSession(db: Db, userId: string, orgId: string | null, days: number): Promise<string> {
  const token = newToken();
  await db.query(
    `insert into sessions (id, user_id, org_id, expires_at) values ($1, $2, $3, now() + make_interval(days => $4))`,
    [hashToken(token), userId, orgId, days],
  );
  return token;
}

// The signed-in user for a cookie token, or null (unknown, expired, or the
// user's organization was removed). Touches last_seen_at at most once a minute.
export async function sessionFromToken(db: Db, token: string): Promise<SignedIn | null> {
  if (!token || token.length > 100) return null;
  const id = hashToken(token);
  const res = await db.query<{
    user_id: string; email: string; name: string; is_super_admin: boolean;
    org_id: string | null; org_name: string | null; slug: string | null; features: Record<string, boolean> | null;
    role: Role | null; stale: boolean;
  }>(
    `select u.id as user_id, u.email, u.name, u.is_super_admin,
            o.id as org_id, o.name as org_name, o.slug, o.features, m.role,
            s.last_seen_at < now() - interval '1 minute' as stale
     from sessions s
     join users u on u.id = s.user_id
     left join memberships m on m.user_id = s.user_id and m.org_id = s.org_id
     left join organizations o on o.id = m.org_id and o.active
     where s.id = $1 and s.expires_at > now()`,
    [id],
  );
  const row = res.rows[0];
  if (!row) return null;
  if (row.stale) await db.query("update sessions set last_seen_at = now() where id = $1", [id]);
  return {
    sessionId: id,
    user: { id: row.user_id, email: row.email, name: row.name, isSuperAdmin: row.is_super_admin },
    org: row.org_id && row.role ? { id: row.org_id, name: row.org_name!, slug: row.slug!, features: row.features ?? {} } : null,
    role: row.org_id && row.role ? row.role : null,
  };
}

export async function endSession(db: Db, sessionId: string): Promise<void> {
  await db.query("delete from sessions where id = $1", [sessionId]);
}

// The organizations a user can switch between, first joined first.
export async function userOrganizations(db: Db, userId: string) {
  const res = await db.query<{ id: string; name: string; slug: string; role: Role }>(
    `select o.id, o.name, o.slug, m.role from memberships m join organizations o on o.id = m.org_id
     where m.user_id = $1 and o.active order by m.created_at`,
    [userId],
  );
  return res.rows;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const key = part.slice(0, i).trim();
    try {
      out[key] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // a malformed cookie from somewhere else: ignore it
    }
  }
  return out;
}
