// What each job kind does (4.11). The worker calls runJob; tests call it directly.
import { traceHeaders, withSpan } from "../telemetry/tracing.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { insertCalls, loadHistory, type CallUsage } from "../chat/repository.js";
import { parseExtractedLead, upsertLead } from "../leads/repository.js";
import { readFile } from "node:fs/promises";
import { getDocument, replaceChunks, setDocumentStatus } from "../knowledge/repository.js";
import type { Job } from "./queue.js";
import { queueOf, type JobQueue } from "./jobQueue.js";
import { deliverWebhook } from "../webhooks/deliver.js";
import { syncLead } from "../integrations/hubspot.js";
import { afterLeadCreated } from "../leads/events.js";

export interface JobDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
  // Redis when REDIS_URL is set (5.5); PostgreSQL otherwise.
  queue?: JobQueue;
}

// services/ai accepts at most 500 messages; older ones are in the summary anyway.
const MAX_MESSAGES = 500;

async function extractLead(deps: JobDeps, conversationId: string): Promise<void> {
  const { summary, messages } = await loadHistory(deps.db, conversationId);
  if (!messages.some((m) => m.role === "user")) return; // nothing the visitor said
  const recent = messages.slice(-MAX_MESSAGES);
  const res = await deps.fetch(`${deps.config.aiServiceUrl}/leads/extract`, {
    method: "POST",
    headers: { "content-type": "application/json", ...traceHeaders() },
    body: JSON.stringify({
      summary,
      messages: recent.map(({ role, content, tokens }) => ({ role, content, tokens })),
    }),
    signal: AbortSignal.timeout(deps.config.aiServiceTimeoutMs * 2),
  });
  const body = (await res.json().catch(() => null)) as { lead?: unknown; usage?: CallUsage[] } | null;
  if (!res.ok) throw new Error(`AI service returned ${res.status}: ${JSON.stringify(body)}`);
  const lead = parseExtractedLead(body?.lead);
  if (!lead || !Array.isArray(body?.usage)) throw new Error("AI service returned an invalid lead");
  const lastId = messages.at(-1)?.id ?? null;
  const saved = await withTransaction(deps.db, async (client) => {
    const row = await upsertLead(client, conversationId, lead, lastId);
    await insertCalls(client, conversationId, null, body.usage!);
    return row;
  });
  // Phase 9: a new lead goes out to the organization's webhooks and CRM.
  if (saved.created) await afterLeadCreated(deps, saved.id);
}

// --- Nightly re-scoring through the Batches API (4.14) ---

const BATCH_LIMIT = 1000;
const COLLECT_EVERY_MS = 15 * 60_000;

async function aiJson(deps: JobDeps, path: string, body?: unknown): Promise<any> {
  const res = await deps.fetch(`${deps.config.aiServiceUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...traceHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(deps.config.aiServiceTimeoutMs * 2),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`AI service ${path} returned ${res.status}: ${JSON.stringify(json)}`);
  return json;
}

async function batchItems(deps: JobDeps, conversationIds: string[]) {
  const items = [];
  for (const id of conversationIds) {
    const { summary, messages } = await loadHistory(deps.db, id);
    if (!messages.length) continue;
    items.push({
      custom_id: id,
      summary,
      messages: messages.slice(-MAX_MESSAGES).map(({ role, content, tokens }) => ({ role, content, tokens })),
    });
  }
  return items;
}

async function rescoreBatch(deps: JobDeps): Promise<void> {
  const versions = await aiJson(deps, "/prompts");
  const current = String(versions?.extraction ?? "");
  const stale = await deps.db.query<{ conversation_id: string }>(
    "select conversation_id from leads where prompt_version <> $1 order by extracted_at limit $2",
    [current, BATCH_LIMIT],
  );
  if (stale.rows.length === 0) return;
  const ids = stale.rows.map((r) => r.conversation_id);
  const items = await batchItems(deps, ids);
  if (items.length === 0) return;
  const { batch_id } = await aiJson(deps, "/batch/extract", { items });
  await queueOf(deps).enqueue("collect_batch", { batchId: batch_id, conversationIds: ids }, { delayMs: COLLECT_EVERY_MS });
}

async function collectBatch(deps: JobDeps, batchId: string, conversationIds: string[]): Promise<void> {
  const items = await batchItems(deps, conversationIds);
  const status = await aiJson(deps, "/batch/collect", { batch_id: batchId, items });
  if (status.status !== "ended") {
    // Batches finish within 24 hours: look again later.
    await queueOf(deps).enqueue("collect_batch", { batchId, conversationIds }, { delayMs: COLLECT_EVERY_MS });
    return;
  }
  for (const entry of status.leads as Array<{ custom_id: string; lead: any; error: string | null; usage: CallUsage | null }>) {
    await withTransaction(deps.db, async (client) => {
      if (entry.usage) await insertCalls(client, entry.custom_id, null, [entry.usage]);
      const lead = parseExtractedLead(entry.lead);
      if (!lead) return;
      // New fields and score; the brief written earlier and the status stay.
      await client.query(
        `update leads set name = $2, company = $3, email = $4, phone = $5, need = $6, budget = $7,
           timeline = $8, intent = $9, confidence = $10, score = $11, score_reasons = $12,
           source_quotes = $13, prompt_version = $14, extracted_at = now(), updated_at = now()
         where conversation_id = $1`,
        [
          entry.custom_id, lead.name, lead.company, lead.email, lead.phone, lead.need, lead.budget,
          lead.timeline, lead.intent, Math.round(lead.confidence * 100) / 100, lead.score,
          JSON.stringify(lead.score_reasons), JSON.stringify(lead.source_quotes), lead.prompt_version,
        ],
      );
    });
  }
}

// --- Knowledge base ingestion (5.2-5.5) ---

async function ingestDocument(deps: JobDeps, documentId: string): Promise<void> {
  const doc = await getDocument(deps.db, documentId);
  if (!doc) return; // deleted meanwhile
  await setDocumentStatus(deps.db, documentId, "processing");
  const bytes = await readFile(doc.storage_path);
  const res = await deps.fetch(`${deps.config.aiServiceUrl}/documents/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", ...traceHeaders() },
    body: JSON.stringify({ filename: doc.filename, content_base64: bytes.toString("base64"), strategy: doc.chunk_strategy }),
    signal: AbortSignal.timeout(300_000),
  });
  const body = (await res.json().catch(() => null)) as any;
  if (res.status === 415 || res.status === 422) {
    // The file itself is the problem: retrying won't help.
    await setDocumentStatus(deps.db, documentId, "failed", String(body?.detail ?? "unreadable file"));
    return;
  }
  if (!res.ok || !Array.isArray(body?.chunks)) throw new Error(`AI service ingest returned ${res.status}`);
  await withTransaction(deps.db, async (client) => {
    await replaceChunks(client, documentId, String(body.title || doc.filename), body.chunks);
    await insertCalls(client, null, null, body.usage ?? [], doc.org_id);
  });
}

export function runJob(deps: JobDeps, job: Job): Promise<void> {
  return withSpan(`job ${job.kind}`, { "job.id": String(job.id), "job.attempt": job.attempts }, () => runJobOnce(deps, job));
}

async function runJobOnce(deps: JobDeps, job: Job): Promise<void> {
  switch (job.kind) {
    case "extract_lead":
      await extractLead(deps, String(job.payload.conversationId));
      return;
    case "ingest_document":
      await ingestDocument(deps, String(job.payload.documentId));
      return;
    case "deliver_webhook":
      await deliverWebhook(deps.db, deps.fetch, String(job.payload.deliveryId), job);
      return;
    case "sync_crm":
      await syncLead(deps, String(job.payload.leadId));
      return;
    case "rescore_batch":
      await rescoreBatch(deps);
      return;
    case "collect_batch":
      await collectBatch(deps, String(job.payload.batchId), job.payload.conversationIds as string[]);
      return;
    default:
      throw new Error(`no handler for job kind ${job.kind}`);
  }
}
