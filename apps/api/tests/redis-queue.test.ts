// The Redis job queue (5.5) follows the same rules as the PostgreSQL one.
// Needs Redis: docker compose up -d (locally) or the CI service; TEST_REDIS_URL
// picks another server. Uses its own key prefix and clears it first.
import { createClient } from "redis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RedisQueue } from "../src/jobs/jobQueue.js";

const URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";
let redis: ReturnType<typeof createClient>;
let clock = 1_000_000;
let queue: RedisQueue;

beforeAll(async () => {
  redis = createClient({ url: URL });
  await redis.connect();
});
afterAll(async () => {
  await redis.quit();
});
beforeEach(async () => {
  await redis.flushDb();
  clock = 1_000_000;
  queue = new RedisQueue(redis, "test:", () => clock);
});

describe("RedisQueue", () => {
  it("runs jobs in order and never hands one out twice", async () => {
    const a = await queue.enqueue("extract_lead", { conversationId: "a" });
    await queue.enqueue("extract_lead", { conversationId: "b" });
    const first = await queue.claim();
    expect(first).toMatchObject({ id: a, kind: "extract_lead", payload: { conversationId: "a" }, attempts: 1 });
    const second = await queue.claim();
    expect(second?.payload).toEqual({ conversationId: "b" });
    expect(await queue.claim()).toBeNull();
  });

  it("dedupes while a job waits or runs, and frees the key when done", async () => {
    expect(await queue.enqueue("ingest_document", {}, { dedupeKey: "d1" })).not.toBeNull();
    expect(await queue.enqueue("ingest_document", {}, { dedupeKey: "d1" })).toBeNull();
    const job = await queue.claim();
    expect(await queue.enqueue("ingest_document", {}, { dedupeKey: "d1" })).toBeNull();
    await queue.complete(job!);
    expect(await queue.enqueue("ingest_document", {}, { dedupeKey: "d1" })).not.toBeNull();
  });

  it("waits for delayed jobs", async () => {
    await queue.enqueue("collect_batch", {}, { delayMs: 60_000 });
    expect(await queue.claim()).toBeNull();
    clock += 60_000;
    expect(await queue.claim()).not.toBeNull();
  });

  it("retries with backoff, then fails for good", async () => {
    await queue.enqueue("extract_lead", {}, { maxAttempts: 2, dedupeKey: "x" });
    const first = await queue.claim();
    expect(await queue.fail(first!, new Error("boom"))).toBe("retry");
    expect(await queue.claim()).toBeNull();
    clock += 30_000;
    const second = await queue.claim();
    expect(second?.attempts).toBe(2);
    expect(await queue.fail(second!, new Error("boom again"))).toBe("failed");
    expect(await queue.status(second!.id)).toMatchObject({ status: "failed", last_error: "boom again" });
    expect(await queue.enqueue("extract_lead", {}, { dedupeKey: "x" })).not.toBeNull();
  });

  it("puts back jobs a crashed worker left running", async () => {
    await queue.enqueue("extract_lead", {});
    await queue.claim();
    expect(await queue.releaseStuck(10)).toBe(0);
    clock += 11 * 60_000;
    expect(await queue.releaseStuck(10)).toBe(1);
    expect((await queue.claim())?.attempts).toBe(2);
  });

  it("remembers when a kind was last queued", async () => {
    expect(await queue.lastEnqueued("rescore_batch")).toBeNull();
    await queue.enqueue("rescore_batch", {});
    expect((await queue.lastEnqueued("rescore_batch"))?.getTime()).toBe(clock);
  });
});

describe("RedisLimiter (6.5)", () => {
  it("counts hits per key inside the window", async () => {
    const { RedisLimiter } = await import("../src/security/rateLimit.js");
    const l = new RedisLimiter(redis, "test-rl:");
    expect((await l.hit("ip:1", 2, 60)).allowed).toBe(true);
    expect((await l.hit("ip:1", 2, 60)).allowed).toBe(true);
    const third = await l.hit("ip:1", 2, 60);
    expect(third.allowed).toBe(false);
    expect(third.retryAfter).toBeGreaterThan(0);
    expect((await l.hit("ip:2", 2, 60)).allowed).toBe(true);
  });
});
