// Invitations (7.8, 7.9): a one-time link to join an organization with a role.
// No email is sent by the product yet: the person who invites copies the link.
import type { Db } from "../db/pool.js";
import { hashToken, newToken, type Role } from "../auth/sessions.js";

export const INVITE_DAYS = 7;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function cleanEmail(v: unknown): string | null {
  const email = typeof v === "string" ? v.trim().toLowerCase().slice(0, 200) : "";
  return EMAIL.test(email) ? email : null;
}

export async function createInvite(
  db: Db,
  i: { orgId: string; email: string; role: Role; invitedBy: string | null; appUrl: string },
): Promise<{ id: string; email: string; role: Role; link: string; expiresAt: Date }> {
  const token = newToken();
  const res = await db.query<{ id: string; expires_at: Date }>(
    `insert into invites (org_id, email, role, token_hash, invited_by, expires_at)
     values ($1, $2, $3, $4, $5, now() + make_interval(days => $6)) returning id, expires_at`,
    [i.orgId, i.email, i.role, hashToken(token), i.invitedBy, INVITE_DAYS],
  );
  return { id: res.rows[0]!.id, email: i.email, role: i.role, link: `${i.appUrl}/invite/${token}`, expiresAt: res.rows[0]!.expires_at };
}
