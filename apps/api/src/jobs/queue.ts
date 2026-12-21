// The job queue in PostgreSQL (4.11, design B3): enqueue, claim, finish, retry.
import type { Pool, PoolClient } from "../db/pool.js";

type Db = Pool | PoolClient;

export type JobKind =
  | "extract_lead"
  | "ingest_document"
  | "deliver_webhook"
  | "sync_crm"
  | "rescore_batch"
  | "collect_batch";

export interface Job {
  id: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
}

export interface EnqueueOptions {
  // Same kind + key while one is queued or running: no second copy.
  dedupeKey?: string;
  delayMs?: number;
  maxAttempts?: number;
}

// Returns the new job's id, or null when an identical job is already waiting.
export async function enqueue(
  db: Db,
  kind: JobKind,
  payload: Record<string, unknown>,
  opts: EnqueueOptions = {},
): Promise<string | null> {
  const res = await db.query<{ id: string }>(
    `insert into jobs (kind, payload, dedupe_key, run_after, max_attempts)
     values ($1, $2, $3, now() + ($4::int * interval '1 millisecond'), $5)
     on conflict (kind, dedupe_key) where dedupe_key is not null and status in ('queued', 'running')
     do nothing
     returning id::text`,
    [kind, JSON.stringify(payload), opts.dedupeKey ?? null, opts.delayMs ?? 0, opts.maxAttempts ?? 5],
  );
  return res.rows[0]?.id ?? null;
}

// Takes the next ready job, or null. SKIP LOCKED: two workers never get the same one.
export async function claim(db: Db): Promise<Job | null> {
  const res = await db.query<Job>(
    `update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
     where id = (
       select id from jobs
       where status = 'queued' and run_after <= now()
       order by run_after, id
       for update skip locked
       limit 1
     )
     returning id::text, kind, payload, attempts, max_attempts`,
  );
  return res.rows[0] ?? null;
}

export async function complete(db: Db, id: string): Promise<void> {
  await db.query("update jobs set status = 'done', finished_at = now(), locked_at = null where id = $1", [id]);
}

// Exponential backoff: 30 s, 1 min, 2 min, 4 min... capped at 1 hour.
export function retryDelayMs(attempts: number): number {
  return Math.min(30_000 * 2 ** (attempts - 1), 3_600_000);
}

// A failed job waits and tries again, until max_attempts; then it stays 'failed'.
export async function fail(db: Db, job: Job, error: unknown): Promise<"retry" | "failed"> {
  const message = error instanceof Error ? error.message : String(error);
  if (job.attempts >= job.max_attempts) {
    await db.query(
      "update jobs set status = 'failed', last_error = $2, finished_at = now(), locked_at = null where id = $1",
      [job.id, message.slice(0, 2000)],
    );
    return "failed";
  }
  await db.query(
    `update jobs set status = 'queued', last_error = $2, locked_at = null,
       run_after = now() + ($3::int * interval '1 millisecond')
     where id = $1`,
    [job.id, message.slice(0, 2000), retryDelayMs(job.attempts)],
  );
  return "retry";
}

// Jobs left 'running' by a worker that crashed go back to the queue.
export async function releaseStuck(db: Db, olderThanMinutes = 10): Promise<number> {
  const res = await db.query(
    `update jobs set status = 'queued', locked_at = null
     where status = 'running' and locked_at < now() - ($1::int * interval '1 minute')`,
    [olderThanMinutes],
  );
  return res.rowCount ?? 0;
}
