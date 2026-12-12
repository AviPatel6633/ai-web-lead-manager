// A small fixed-window rate limiter kept in memory (6.5, sellable v1).
// Good for one API instance; with several instances this moves to Redis.
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();

  constructor(private max: number, private windowMs: number, private now: () => number = Date.now) {}

  // True if this hit is allowed. Also returns seconds until the window resets.
  hit(key: string): { ok: boolean; retryAfter: number } {
    const t = this.now();
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + this.windowMs };
      this.hits.set(key, entry);
      if (this.hits.size > 50_000) this.sweep(t);
    }
    entry.count += 1;
    return { ok: entry.count <= this.max, retryAfter: Math.ceil((entry.resetAt - t) / 1000) };
  }

  private sweep(t: number) {
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
  }
}
