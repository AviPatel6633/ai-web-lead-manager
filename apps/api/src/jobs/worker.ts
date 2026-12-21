// The worker loop (4.11): end idle chats, then run ready jobs one by one.
import { claim, complete, enqueue, fail, releaseStuck } from "./queue.js";
import { runJob, type JobDeps } from "./handlers.js";

export interface WorkerOptions {
  idleMinutes: number;
}

// Ends chats whose visitor has been quiet for `idleMinutes` and queues their
// extraction. Returns how many ended.
export async function endIdleConversations(deps: JobDeps, idleMinutes: number): Promise<number> {
  const res = await deps.db.query<{ id: string }>(
    `update conversations set status = 'ended', ended_at = now()
     where status = 'open' and updated_at < now() - ($1::int * interval '1 minute')
       and exists (select 1 from messages m where m.conversation_id = conversations.id and m.role = 'user')
     returning id`,
    [idleMinutes],
  );
  for (const row of res.rows) {
    await enqueue(deps.db, "extract_lead", { conversationId: row.id }, { dedupeKey: row.id });
  }
  return res.rows.length;
}

// One pass: sweep, then run jobs until none is ready. Returns jobs run.
export async function runOnce(deps: JobDeps, opts: WorkerOptions): Promise<number> {
  await releaseStuck(deps.db);
  await endIdleConversations(deps, opts.idleMinutes);
  let ran = 0;
  for (;;) {
    const job = await claim(deps.db);
    if (!job) return ran;
    ran++;
    try {
      await runJob(deps, job);
      await complete(deps.db, job.id);
    } catch (err) {
      const outcome = await fail(deps.db, job, err);
      console.error(`Job ${job.id} (${job.kind}) failed, ${outcome === "retry" ? "will retry" : "giving up"}:`, err);
    }
  }
}

export async function runForever(deps: JobDeps, opts: WorkerOptions & { pollMs: number }): Promise<never> {
  for (;;) {
    try {
      await runOnce(deps, opts);
    } catch (err) {
      console.error("Worker pass failed (database down?):", err);
    }
    await new Promise((r) => setTimeout(r, opts.pollMs));
  }
}
