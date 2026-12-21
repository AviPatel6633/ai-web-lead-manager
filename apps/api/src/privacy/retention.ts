// 11.8 Retention: once a day the worker erases chats whose last message is older
// than their business's retention period (settings.retentionDays, else
// DATA_RETENTION_DAYS). Each business gets one "retention" erasure record a day.
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { deleteFiles, eraseConversations, recordErasure } from "./erase.js";

const BATCH = 200;

export async function sweepExpired(db: Pool, config: Config, now = new Date()): Promise<number> {
  const day = now.toISOString().slice(0, 10);
  const first = await db.query(
    "insert into maintenance_runs (task, day) values ('retention', $1) on conflict do nothing returning task",
    [day],
  );
  if (first.rowCount === 0) return 0; // already ran today
  const fallback = config.dataRetentionDays ?? 365;
  const orgs = await db.query<{ id: string; days: number }>(
    `select id, coalesce((settings->>'retentionDays')::int, $1) as days from organizations`,
    [fallback],
  );
  let total = 0;
  for (const org of orgs.rows) {
    let erasedConversations = 0;
    let erasedLeads = 0;
    let erasedFiles = 0;
    for (;;) {
      const ids = (await db.query<{ id: string }>(
        `select id from conversations
         where org_id = $1 and updated_at < $2::timestamptz - make_interval(days => $3) limit $4`,
        [org.id, now.toISOString(), org.days, BATCH],
      )).rows.map((r) => r.id);
      if (ids.length === 0) break;
      const erased = await withTransaction(db, (client) => eraseConversations(client, ids));
      erasedFiles += await deleteFiles(erased.files);
      erasedConversations += erased.conversations;
      erasedLeads += erased.leads;
      if (ids.length < BATCH) break;
    }
    if (erasedConversations > 0) {
      await recordErasure(db, {
        orgId: org.id, reason: "retention", files: erasedFiles,
        erased: { conversations: erasedConversations, leads: erasedLeads, files: [] },
      });
      total += erasedConversations;
    }
  }
  await db.query("update maintenance_runs set detail = $2 where task = 'retention' and day = $1", [day, JSON.stringify({ conversations: total })]);
  if (total > 0) console.log(`Retention: erased ${total} chats past their retention period`);
  return total;
}
