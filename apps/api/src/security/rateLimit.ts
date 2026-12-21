// Rate limits per site key and per visitor IP (6.5): fixed one-minute windows.
// Redis when REDIS_URL is set, so every API container shares the counts;
// in memory otherwise (one process, fine for development).
import type { createClient } from "redis";

export interface Limiter {
  // Counts one hit; allowed=false once `limit` hits happened in this window.
  hit(key: string, limit: number, windowSeconds: number): Promise<{ allowed: boolean; retryAfter: number }>;
}

export class MemoryLimiter implements Limiter {
  private counts = new Map<string, { n: number; resetAt: number }>();
  constructor(private now: () => number = Date.now) {}

  async hit(key: string, limit: number, windowSeconds: number) {
    const now = this.now();
    let entry = this.counts.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { n: 0, resetAt: now + windowSeconds * 1000 };
      this.counts.set(key, entry);
    }
    entry.n++;
    if (this.counts.size > 50_000) {
      for (const [k, v] of this.counts) if (v.resetAt <= now) this.counts.delete(k);
    }
    return { allowed: entry.n <= limit, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
  }
}

export class RedisLimiter implements Limiter {
  constructor(private redis: ReturnType<typeof createClient>, private prefix = "rl:") {}

  async hit(key: string, limit: number, windowSeconds: number) {
    const k = `${this.prefix}${key}`;
    const n = await this.redis.incr(k);
    if (n === 1) await this.redis.expire(k, windowSeconds);
    const ttl = await this.redis.ttl(k);
    return { allowed: n <= limit, retryAfter: ttl > 0 ? ttl : windowSeconds };
  }
}
