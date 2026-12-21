// Webhooks (9.7): when something happens (a new lead), every active webhook of
// that organization gets a signed POST, delivered by the worker with retries.
//
// Signature header, like Stripe's:
//   X-LeadManager-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
// The receiver recomputes it with its secret and rejects old timestamps.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Db, Pool } from "../db/pool.js";
import type { Job } from "../jobs/queue.js";

export const SIGNATURE_HEADER = "x-leadmanager-signature";
export const WEBHOOK_EVENTS = ["lead.created"] as const;
const TIMEOUT_MS = 10_000;

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(24).toString("base64url")}`;
}

export function signPayload(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

// What a receiver does (also in docs/Phase-9-Design.md): check the signature
// and that it is fresh (5 minutes), so a captured request can't be replayed.
export function verifySignature(secret: string, body: string, header: string, toleranceSec = 300, now = Date.now() / 1000): boolean {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=", 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now - t) > toleranceSec || !parts.v1) return false;
  const want = Buffer.from(signPayload(secret, body, t).split("v1=")[1]!, "hex");
  const got = Buffer.from(parts.v1, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

// SSRF guard: a webhook must be a public HTTPS address. Checked when it is
// saved and again before every delivery (the DNS answer can change).
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return (
    a === 10 || a === 127 || a === 0 ||
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    a >= 224 // multicast and reserved
  );
}

export async function webhookUrlProblem(raw: string, resolve = lookup): Promise<string | null> {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:") return "Use an https:// address";
  if (url.username || url.password) return "Leave the user name and password out of the address";
  if (url.port && url.port !== "443") return "Use the standard HTTPS port";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
    return "The address must be reachable on the internet";
  }
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await resolve(host, { all: true })).map((r) => r.address);
  } catch {
    return "That address doesn't resolve";
  }
  if (!addresses.length || addresses.some(isPrivateAddress)) return "The address must be reachable on the internet";
  return null;
}

// Records one delivery per subscribed webhook and queues it. Called after the
// event's own transaction has committed.
export async function emitEvent(
  db: Db,
  enqueue: (deliveryId: string) => Promise<unknown>,
  orgId: string,
  event: (typeof WEBHOOK_EVENTS)[number],
  data: Record<string, unknown>,
): Promise<number> {
  const hooks = await db.query<{ id: string }>(
    "select id from webhooks where org_id = $1 and active and $2 = any(events)",
    [orgId, event],
  );
  for (const hook of hooks.rows) {
    const payload = { event, created_at: new Date().toISOString(), data };
    const row = await db.query<{ id: string }>(
      "insert into webhook_deliveries (org_id, webhook_id, event, payload) values ($1, $2, $3, $4) returning id",
      [orgId, hook.id, event, JSON.stringify(payload)],
    );
    await enqueue(row.rows[0]!.id);
  }
  return hooks.rowCount ?? 0;
}

// The deliver_webhook job: one POST. A non-2xx answer or a network error
// throws, so the queue retries with backoff; the last failure marks it failed.
export async function deliverWebhook(db: Pool, fetchFn: typeof fetch, deliveryId: string, job: Pick<Job, "attempts" | "max_attempts">, resolve = lookup): Promise<void> {
  const row = await db.query<{ url: string; secret: string; event: string; payload: unknown; status: string; active: boolean }>(
    `select w.url, w.secret, w.active, d.event, d.payload, d.status
     from webhook_deliveries d join webhooks w on w.id = d.webhook_id where d.id = $1`,
    [deliveryId],
  );
  const d = row.rows[0];
  if (!d || d.status !== "pending" || !d.active) return; // deleted, done, or switched off meanwhile
  const finalTry = job.attempts >= job.max_attempts;
  const record = (status: "pending" | "delivered" | "failed", responseStatus: number | null, error: string | null) =>
    db.query(
      `update webhook_deliveries set status = $2, attempts = attempts + 1, response_status = $3, last_error = $4,
         delivered_at = case when $2 = 'delivered' then now() else delivered_at end
       where id = $1`,
      [deliveryId, status, responseStatus, error],
    );

  const problem = await webhookUrlProblem(d.url, resolve);
  if (problem) {
    await record("failed", null, `Blocked: ${problem}`);
    return; // retrying won't help
  }
  const body = JSON.stringify(d.payload);
  let res: Response;
  try {
    res = await fetchFn(d.url, {
      method: "POST",
      redirect: "manual", // a redirect could point at an internal address
      headers: {
        "content-type": "application/json",
        "user-agent": "AIWebLeadManager-Webhooks/1",
        "x-leadmanager-event": d.event,
        "x-leadmanager-delivery": deliveryId,
        [SIGNATURE_HEADER]: signPayload(d.secret, body),
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await record(finalTry ? "failed" : "pending", null, message.slice(0, 500));
    throw new Error(`Webhook delivery failed: ${message}`);
  }
  if (res.status >= 200 && res.status < 300) {
    await record("delivered", res.status, null);
    return;
  }
  await record(finalTry ? "failed" : "pending", res.status, `HTTP ${res.status}`);
  throw new Error(`Webhook answered HTTP ${res.status}`);
}
