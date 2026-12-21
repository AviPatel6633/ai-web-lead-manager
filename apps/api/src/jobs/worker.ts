// The worker loop (4.11): end idle chats, then run ready jobs one by one.
import { queueOf } from "./jobQueue.js";
import { runJob, type JobDeps } from "./handlers.js";
import { setDocumentStatus } from "../knowledge/repository.js";
import { checkAlerts } from "../monitoring/alerts.js";
import { sweepExpired } from "../privacy/retention.js";

export interface WorkerOptions {
  idleMinutes: number;
  // UTC hour for the nightly re-scoring batch (4.14); undefined or -1 = off.
  rescoreHourUtc?: number;
  now?: () => Date;
}

// Queues one rescore_batch a day, in the chosen UTC hour.
export async function maybeScheduleRescore(deps: JobDeps, hourUtc: number | undefined, now: Date): Promise<boolean> {
  if (hourUtc === undefined || hourUtc < 0 || now.getUTCHours() !== hourUtc) return false;
  const queue = queueOf(deps);
  const last = await queue.lastEnqueued("rescore_batch");
  if (last && now.getTime() - last.getTime() < 20 * 3600_000) return false;
  await queue.enqueue("rescore_batch", {}, { dedupeKey: "nightly" });
  return true;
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
    await queueOf(deps).enqueue("extract_lead", { conversationId: row.id }, { dedupeKey: row.id });
  }
  return res.rows.length;
}

// One pass: sweep, then run jobs until none is ready. Returns jobs run.
export async function runOnce(deps: JobDeps, opts: WorkerOptions): Promise<number> {
  const queue = queueOf(deps);
  await queue.releaseStuck();
  await endIdleConversations(deps, opts.idleMinutes);
  await maybeScheduleRescore(deps, opts.rescoreHourUtc, (opts.now ?? (() => new Date()))());
  // 11.5: spend and failed-job alerts (at most every 5 minutes; never stops the jobs).
  await checkAlerts(deps, (opts.now ?? (() => new Date()))()).catch((err) => console.error("Alert check failed:", err));
  // 11.8: once a day, erase chats past their retention period.
  await sweepExpired(deps.db, deps.config, (opts.now ?? (() => new Date()))()).catch((err) => console.error("Retention sweep failed:", err));
  let ran = 0;
  for (;;) {
    const job = await queue.claim();
    if (!job) return ran;
    ran++;
    try {
      await runJob(deps, job);
      await queue.complete(job);
    } catch (err) {
      const outcome = await queue.fail(job, err);
      if (outcome === "failed" && job.kind === "ingest_document") {
        await setDocumentStatus(deps.db, String(job.payload.documentId), "failed", String(err).slice(0, 500));
      }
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
