// 11.8 The delete path. Erasing a chat removes everything personal that came
// from it: the messages, the lead (with its notes and corrections), attached
// files, the assistant's drafts and sent-email copies for that lead, webhook
// deliveries that carried it, and assistant runs that quoted it. Cost records
// (llm_calls) stay, unlinked, because they hold no personal data and the
// monthly budget still needs them.
//
// Not reachable from here: copies already sent to the business's own systems
// (webhook receivers, HubSpot) and their email inboxes. The dashboard says so.
import { createHash } from "node:crypto";
import { unlink } from "node:fs/promises";
import type { Db } from "../db/pool.js";

export interface Erased {
  conversations: number;
  leads: number;
  files: string[];
}

// Erases the given chats. Run it inside one transaction (with RLS for a
// dashboard request, so only the caller's own chats can be touched). Returns
// the attachment files to delete once the transaction has committed.
export async function eraseConversations(db: Db, ids: string[]): Promise<Erased> {
  if (ids.length === 0) return { conversations: 0, leads: 0, files: [] };
  const leads = (await db.query<{ id: string }>("select id from leads where conversation_id = any($1::uuid[])", [ids])).rows.map((r) => r.id);
  const files = (await db.query<{ storage_path: string }>(
    "select storage_path from attachments where conversation_id = any($1::uuid[])", [ids],
  )).rows.map((r) => r.storage_path);

  await db.query("update llm_calls set conversation_id = null, message_id = null where conversation_id = any($1::uuid[])", [ids]);
  if (leads.length > 0) {
    await db.query(
      "delete from outbox where action_id in (select id from agent_actions where lead_id = any($1::uuid[]))", [leads],
    );
    await db.query("delete from agent_actions where lead_id = any($1::uuid[])", [leads]);
    // Assistant runs whose steps quote one of these leads.
    await db.query(
      "delete from agent_runs r where exists (select 1 from unnest($1::text[]) as l(id) where r.steps::text like '%' || l.id || '%')",
      [leads],
    );
  }
  await db.query("delete from webhook_deliveries where payload->'data'->>'conversation_id' = any($1::text[])", [ids]);
  const gone = await db.query("delete from conversations where id = any($1::uuid[])", [ids]);
  return { conversations: gone.rowCount ?? 0, leads: leads.length, files };
}

// Deletes attachment files after the database change committed (storage_path is
// kept exactly as the file was written). A file that is already gone is fine;
// any other failure is logged and doesn't undo the erasure.
export async function deleteFiles(files: string[]): Promise<number> {
  let deleted = 0;
  for (const f of files) {
    try {
      await unlink(f);
      deleted++;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error("Could not delete an attachment file:", err);
    }
  }
  return deleted;
}

export function emailHash(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

// The chats of one person, found by the email they gave: as a lead's email, or
// typed in one of their own messages.
export async function conversationsOfEmail(db: Db, email: string): Promise<string[]> {
  const clean = email.trim().toLowerCase();
  const r = await db.query<{ id: string }>(
    `select conversation_id as id from leads where lower(email) = $1
     union
     select distinct conversation_id from messages where role = 'user' and position($1 in lower(content)) > 0`,
    [clean],
  );
  return r.rows.map((x) => x.id);
}

export async function recordErasure(
  db: Db,
  e: { orgId: string; reason: "request" | "conversation" | "retention"; email?: string; erased: Erased; files: number; by?: string | null },
): Promise<void> {
  await db.query(
    `insert into erasures (org_id, reason, email_sha256, conversations, leads, files, erased_by)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [e.orgId, e.reason, e.email ? emailHash(e.email) : null, e.erased.conversations, e.erased.leads, e.files, e.by ?? null],
  );
}
