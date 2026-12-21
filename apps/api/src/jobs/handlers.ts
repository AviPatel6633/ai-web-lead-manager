// What each job kind does (4.11). The worker calls runJob; tests call it directly.
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import { insertCalls, loadHistory, type CallUsage } from "../chat/repository.js";
import { parseExtractedLead, upsertLead } from "../leads/repository.js";
import type { Job } from "./queue.js";

export interface JobDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
}

// services/ai accepts at most 500 messages; older ones are in the summary anyway.
const MAX_MESSAGES = 500;

async function extractLead(deps: JobDeps, conversationId: string): Promise<void> {
  const { summary, messages } = await loadHistory(deps.db, conversationId);
  if (!messages.some((m) => m.role === "user")) return; // nothing the visitor said
  const recent = messages.slice(-MAX_MESSAGES);
  const res = await deps.fetch(`${deps.config.aiServiceUrl}/leads/extract`, {
    method: "POST",
    headers: { "content-type": "application/json" },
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
  await withTransaction(deps.db, async (client) => {
    await upsertLead(client, conversationId, lead, lastId);
    await insertCalls(client, conversationId, null, body.usage!);
  });
}

export async function runJob(deps: JobDeps, job: Job): Promise<void> {
  switch (job.kind) {
    case "extract_lead":
      await extractLead(deps, String(job.payload.conversationId));
      return;
    default:
      throw new Error(`no handler for job kind ${job.kind}`);
  }
}
