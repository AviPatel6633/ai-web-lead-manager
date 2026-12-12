// The lead worker: after each reply, turn the conversation into a lead.
//
// It runs in the background so the visitor never waits for it. One conversation
// is processed at a time; a reply that arrives while it runs schedules one more
// pass. `idle()` lets tests (and a graceful shutdown) wait until it is done.
import type { Alerter } from "../alerts/send.js";
import { toHistory } from "../chat/history.js";
import { loadHistory, type CallUsage } from "../chat/repository.js";
import { isUsageList } from "../chat/service.js";
import { getClient, type Client } from "../clients/repository.js";
import { aiProfile } from "../clients/settings.js";
import type { Config } from "../config.js";
import type { Pool } from "../db/pool.js";
import { withTransaction } from "../db/transaction.js";
import {
  extractionState,
  markAlerted,
  recordAlert,
  upsertLead,
  type LeadFields,
} from "./repository.js";

export interface LeadWorkerDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
  alerter: Alerter;
}

const CONTACT_HINT = /@|\d{6,}|\d{3}[\s-]\d{3}/;

function parseLead(body: unknown): { lead: LeadFields; usage: CallUsage[] } | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || !isUsageList(b.usage)) return null;
  const l = b.lead as Record<string, unknown> | null;
  if (!l || typeof l !== "object") return null;
  const str = (k: string) => (typeof l[k] === "string" && (l[k] as string).trim() ? (l[k] as string).trim() : null);
  const intent = l.intent === "hot" || l.intent === "warm" ? l.intent : "cold";
  const score = Number.isInteger(l.score) ? Math.max(0, Math.min(100, l.score as number)) : 0;
  return {
    lead: {
      name: str("name"),
      email: str("email"),
      phone: str("phone"),
      company: str("company"),
      need: str("need"),
      budget: str("budget"),
      timeline: str("timeline"),
      location: str("location"),
      intent,
      summary: str("summary") ?? "",
      score,
    },
    usage: b.usage,
  };
}

export class LeadWorker {
  private running = new Map<string, Promise<void>>();
  private again = new Set<string>();

  constructor(private deps: LeadWorkerDeps) {}

  enqueue(conversationId: string): void {
    if (this.running.has(conversationId)) {
      this.again.add(conversationId);
      return;
    }
    const run = (async () => {
      do {
        this.again.delete(conversationId);
        try {
          await this.process(conversationId);
        } catch (err) {
          console.error(`Lead extraction failed for conversation ${conversationId}:`, err);
        }
      } while (this.again.has(conversationId));
      this.running.delete(conversationId);
    })();
    this.running.set(conversationId, run);
  }

  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running.values()]);
  }

  async process(conversationId: string): Promise<void> {
    const { db, config } = this.deps;
    const state = await extractionState(db, conversationId);
    if (!state.newestId || state.newestId === state.extractedThrough) return;

    const saved = await loadHistory(db, conversationId);
    const turns = toHistory(saved.messages);
    if (turns.length === 0) return;
    const lastUser = [...turns].reverse().find((t) => t.role === "user")?.content ?? "";
    // Save money: skip the very first message unless it already has contact details.
    if (state.userMessages < 2 && !CONTACT_HINT.test(lastUser)) return;

    const conv = await db.query<{ client_id: string | null }>("select client_id from conversations where id = $1", [
      conversationId,
    ]);
    const clientId = conv.rows[0]?.client_id ?? null;
    const client: Client | null = clientId ? await getClient(db, clientId) : null;

    const res = await this.deps.fetch(`${config.aiServiceUrl}/extract`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        summary: saved.summary,
        messages: turns.map(({ role, content, tokens }) => ({ role, content, tokens })),
        ...(client ? { client: aiProfile(client.name, client.settings) } : {}),
      }),
      signal: AbortSignal.timeout(config.aiServiceTimeoutMs),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`AI service /extract returned ${res.status}: ${JSON.stringify(body)}`);
    const parsed = parseLead(body);
    if (!parsed) throw new Error(`AI service /extract returned an unexpected body: ${JSON.stringify(body)}`);

    const lead = await withTransaction(db, async (tx) => {
      for (const u of parsed.usage) {
        await tx.query(
          `insert into llm_calls (conversation_id, message_id, task, model, input_tokens, output_tokens, cost_usd, latency_ms)
           values ($1, null, $2, $3, $4, $5, $6, $7)`,
          [conversationId, u.task, u.model, u.input_tokens, u.output_tokens, u.cost_usd, u.latency_ms],
        );
      }
      return upsertLead(tx, conversationId, clientId, parsed.lead, state.newestId);
    });

    // Alert once, as soon as the lead has a way to contact them.
    if ((lead.email || lead.phone) && !lead.alertedAt && (await markAlerted(db, lead.id))) {
      const page = await db.query<{ page_url: string | null }>("select page_url from conversations where id = $1", [
        conversationId,
      ]);
      const results = await this.deps.alerter.send(client, { ...lead, pageUrl: page.rows[0]?.page_url ?? null });
      for (const r of results) await recordAlert(db, lead.id, r.channel, r.status, r.detail);
    }
  }
}
