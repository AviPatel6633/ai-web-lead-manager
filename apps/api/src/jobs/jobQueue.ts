// One job-queue interface, two stores (design B3, step 5.5): PostgreSQL by
// default, Redis when REDIS_URL is set. Same rules in both: dedupe keys,
// delayed retries with backoff, and releasing jobs a crashed worker left running.
import { createClient } from "redis";
import type { Pool, PoolClient } from "../db/pool.js";
import * as pg from "./queue.js";
import type { EnqueueOptions, Job, JobKind } from "./queue.js";

export interface JobQueue {
  enqueue(kind: JobKind, payload: Record<string, unknown>, opts?: EnqueueOptions): Promise<string | null>;
  claim(): Promise<Job | null>;
  complete(job: Job): Promise<void>;
  fail(job: Job, error: unknown): Promise<"retry" | "failed">;
  releaseStuck(olderThanMinutes?: number): Promise<number>;
  // When a job of this kind was last queued (the nightly schedule uses it).
  lastEnqueued(kind: JobKind): Promise<Date | null>;
}

export class PgQueue implements JobQueue {
  constructor(private db: Pool | PoolClient) {}
  enqueue(kind: JobKind, payload: Record<string, unknown>, opts?: EnqueueOptions) {
    return pg.enqueue(this.db, kind, payload, opts);
  }
  claim() {
    return pg.claim(this.db);
  }
  complete(job: Job) {
    return pg.complete(this.db, job.id);
  }
  fail(job: Job, error: unknown) {
    return pg.fail(this.db, job, error);
  }
  releaseStuck(olderThanMinutes?: number) {
    return pg.releaseStuck(this.db, olderThanMinutes);
  }
  async lastEnqueued(kind: JobKind) {
    const r = await this.db.query<{ at: Date | null }>("select max(created_at) as at from jobs where kind = $1", [kind]);
    return r.rows[0]?.at ?? null;
  }
}

type Redis = ReturnType<typeof createClient>;

// Moves the first due job from ready to running in one step, so two workers
// never take the same job.
const CLAIM = `
local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 1)
if #ids == 0 then return false end
redis.call('ZREM', KEYS[1], ids[1])
redis.call('ZADD', KEYS[2], ARGV[1], ids[1])
local key = ARGV[2] .. ids[1]
redis.call('HINCRBY', key, 'attempts', 1)
redis.call('HSET', key, 'status', 'running')
return ids[1]`;

export class RedisQueue implements JobQueue {
  constructor(
    private redis: Redis,
    private prefix = "jobs:",
    private now: () => number = Date.now,
  ) {}

  static async connect(url: string, prefix?: string): Promise<RedisQueue> {
    const redis = createClient({ url });
    redis.on("error", (err) => console.error("Redis error:", err));
    await redis.connect();
    return new RedisQueue(redis, prefix);
  }

  private k(name: string) {
    return `${this.prefix}${name}`;
  }

  async enqueue(kind: JobKind, payload: Record<string, unknown>, opts: EnqueueOptions = {}) {
    if (opts.dedupeKey) {
      const ok = await this.redis.set(this.k(`dedupe:${kind}:${opts.dedupeKey}`), "pending", { NX: true });
      if (ok === null) return null;
    }
    const id = String(await this.redis.incr(this.k("seq")));
    await this.redis.hSet(this.k(`job:${id}`), {
      kind,
      payload: JSON.stringify(payload),
      attempts: "0",
      max_attempts: String(opts.maxAttempts ?? 5),
      status: "queued",
      dedupe_key: opts.dedupeKey ?? "",
    });
    if (opts.dedupeKey) await this.redis.set(this.k(`dedupe:${kind}:${opts.dedupeKey}`), id);
    await this.redis.zAdd(this.k("ready"), { score: this.now() + (opts.delayMs ?? 0), value: id });
    await this.redis.set(this.k(`last:${kind}`), String(this.now()));
    return id;
  }

  async claim(): Promise<Job | null> {
    const id = (await this.redis.eval(CLAIM, {
      keys: [this.k("ready"), this.k("running")],
      arguments: [String(this.now()), this.k("job:")],
    })) as string | null;
    if (!id) return null;
    const h = await this.redis.hGetAll(this.k(`job:${id}`));
    return {
      id,
      kind: h.kind as JobKind,
      payload: JSON.parse(h.payload ?? "{}"),
      attempts: Number(h.attempts),
      max_attempts: Number(h.max_attempts),
    };
  }

  private async release(job: Job) {
    const key = await this.redis.hGet(this.k(`job:${job.id}`), "dedupe_key");
    if (key) await this.redis.del(this.k(`dedupe:${job.kind}:${key}`));
  }

  async complete(job: Job) {
    await this.redis.zRem(this.k("running"), job.id);
    await this.redis.hSet(this.k(`job:${job.id}`), { status: "done" });
    await this.redis.expire(this.k(`job:${job.id}`), 7 * 24 * 3600);
    await this.release(job);
  }

  async fail(job: Job, error: unknown): Promise<"retry" | "failed"> {
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
    await this.redis.zRem(this.k("running"), job.id);
    if (job.attempts >= job.max_attempts) {
      await this.redis.hSet(this.k(`job:${job.id}`), { status: "failed", last_error: message });
      await this.redis.expire(this.k(`job:${job.id}`), 30 * 24 * 3600);
      await this.release(job);
      return "failed";
    }
    await this.redis.hSet(this.k(`job:${job.id}`), { status: "queued", last_error: message });
    await this.redis.zAdd(this.k("ready"), { score: this.now() + pg.retryDelayMs(job.attempts), value: job.id });
    return "retry";
  }

  async releaseStuck(olderThanMinutes = 10) {
    const cutoff = this.now() - olderThanMinutes * 60_000;
    const stuck = await this.redis.zRangeByScore(this.k("running"), "-inf", cutoff);
    for (const id of stuck) {
      await this.redis.zRem(this.k("running"), id);
      await this.redis.hSet(this.k(`job:${id}`), { status: "queued" });
      await this.redis.zAdd(this.k("ready"), { score: this.now(), value: id });
    }
    return stuck.length;
  }

  async lastEnqueued(kind: JobKind) {
    const at = await this.redis.get(this.k(`last:${kind}`));
    return at ? new Date(Number(at)) : null;
  }

  async status(id: string) {
    return this.redis.hGetAll(this.k(`job:${id}`));
  }

  async close() {
    await this.redis.quit();
  }
}

// The queue to use: the one in deps, or PostgreSQL.
export function queueOf(deps: { db: Pool; queue?: JobQueue }): JobQueue {
  return deps.queue ?? new PgQueue(deps.db);
}
