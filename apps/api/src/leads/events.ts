// What happens when a lead is created (Phase 9): a lead.created webhook to each
// subscribed endpoint (9.7) and a sync to the connected CRM (9.8), each as its
// own job so a slow receiver never holds up extraction.
import type { JobDeps } from "../jobs/handlers.js";
import { queueOf } from "../jobs/jobQueue.js";
import { featureOn } from "../orgs/features.js";
import { emitEvent } from "../webhooks/deliver.js";

// The lead as receivers see it: fields, score and where it came from.
export async function leadEventData(deps: JobDeps, leadId: string) {
  const r = await deps.db.query(
    `select l.id, l.org_id, l.conversation_id, l.name, l.company, l.email, l.phone, l.need, l.budget, l.timeline,
            l.intent, l.score, l.summary, l.status, l.created_at, c.website_id, w.name as website, c.page_url,
            o.features
     from leads l join conversations c on c.id = l.conversation_id
     join organizations o on o.id = l.org_id
     left join websites w on w.id = c.website_id
     where l.id = $1`,
    [leadId],
  );
  return r.rows[0] ?? null;
}

export async function afterLeadCreated(deps: JobDeps, leadId: string): Promise<void> {
  const lead = await leadEventData(deps, leadId);
  if (!lead) return;
  const { features, org_id: orgId, ...data } = lead;
  const queue = queueOf(deps);
  if (featureOn(features, "webhooks")) {
    await emitEvent(deps.db, (deliveryId) => queue.enqueue("deliver_webhook", { deliveryId }, { maxAttempts: 6 }), orgId, "lead.created", data);
  }
  if (featureOn(features, "crm")) {
    const connected = await deps.db.query("select 1 from integrations where org_id = $1 and provider = 'hubspot'", [orgId]);
    if (connected.rowCount) await queue.enqueue("sync_crm", { leadId }, { dedupeKey: `hubspot:${leadId}` });
  }
}
