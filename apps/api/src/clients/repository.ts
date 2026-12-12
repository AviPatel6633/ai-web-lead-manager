// Every SQL query about client businesses.
import { randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "../db/pool.js";
import { settingsFromDb, type ClientSettings } from "./settings.js";

type Db = Pool | PoolClient;

export interface Client {
  id: string;
  siteKey: string;
  name: string;
  isDemo: boolean;
  active: boolean;
  settings: ClientSettings;
  allowedOrigins: string[];
  alertEmails: string[];
  sheetWebhookUrl: string | null;
  monthlyBudgetUsd: number;
  createdAt: string;
  updatedAt: string;
}

interface ClientRow {
  id: string;
  site_key: string;
  name: string;
  is_demo: boolean;
  active: boolean;
  settings: unknown;
  allowed_origins: string[];
  alert_emails: string[];
  sheet_webhook_url: string | null;
  monthly_budget_usd: string;
  created_at: Date;
  updated_at: Date;
}

function toClient(r: ClientRow): Client {
  return {
    id: r.id,
    siteKey: r.site_key,
    name: r.name,
    isDemo: r.is_demo,
    active: r.active,
    settings: settingsFromDb(r.settings),
    allowedOrigins: r.allowed_origins,
    alertEmails: r.alert_emails,
    sheetWebhookUrl: r.sheet_webhook_url,
    monthlyBudgetUsd: Number(r.monthly_budget_usd),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export function newSiteKey(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "site";
  return `${slug}-${randomBytes(3).toString("hex")}`;
}

export async function getClientBySiteKey(db: Db, siteKey: string): Promise<Client | null> {
  const res = await db.query<ClientRow>("select * from clients where site_key = $1", [siteKey]);
  return res.rows[0] ? toClient(res.rows[0]) : null;
}

export async function getClient(db: Db, id: string): Promise<Client | null> {
  const res = await db.query<ClientRow>("select * from clients where id = $1", [id]);
  return res.rows[0] ? toClient(res.rows[0]) : null;
}

export interface ClientSummary extends Client {
  monthSpendUsd: number;
  conversationCount: number;
  leadCount: number;
  newLeadCount: number;
}

export async function listClients(db: Db): Promise<ClientSummary[]> {
  const res = await db.query<ClientRow & { month_spend: string; conversation_count: string; lead_count: string; new_lead_count: string }>(
    `select c.*,
       coalesce((select sum(l.cost_usd) from llm_calls l join conversations v on v.id = l.conversation_id
                 where v.client_id = c.id and l.created_at >= date_trunc('month', now())), 0) as month_spend,
       (select count(*) from conversations v where v.client_id = c.id) as conversation_count,
       (select count(*) from leads d where d.client_id = c.id) as lead_count,
       (select count(*) from leads d where d.client_id = c.id and d.status = 'new'
          and (d.email is not null or d.phone is not null)) as new_lead_count
     from clients c
     order by c.is_demo, c.name`,
  );
  return res.rows.map((r) => ({
    ...toClient(r),
    monthSpendUsd: Number(r.month_spend),
    conversationCount: Number(r.conversation_count),
    leadCount: Number(r.lead_count),
    newLeadCount: Number(r.new_lead_count),
  }));
}

export interface ClientInput {
  siteKey: string;
  name: string;
  isDemo: boolean;
  active: boolean;
  settings: ClientSettings;
  allowedOrigins: string[];
  alertEmails: string[];
  sheetWebhookUrl: string | null;
  monthlyBudgetUsd: number;
}

export async function createClient(db: Db, c: ClientInput): Promise<Client> {
  const res = await db.query<ClientRow>(
    `insert into clients (site_key, name, is_demo, active, settings, allowed_origins, alert_emails,
                          sheet_webhook_url, monthly_budget_usd)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     returning *`,
    [c.siteKey, c.name, c.isDemo, c.active, JSON.stringify(c.settings), c.allowedOrigins, c.alertEmails,
     c.sheetWebhookUrl, c.monthlyBudgetUsd],
  );
  return toClient(res.rows[0]!);
}

export async function updateClient(db: Db, id: string, c: ClientInput): Promise<Client | null> {
  const res = await db.query<ClientRow>(
    `update clients set site_key = $2, name = $3, is_demo = $4, active = $5, settings = $6,
       allowed_origins = $7, alert_emails = $8, sheet_webhook_url = $9, monthly_budget_usd = $10,
       updated_at = now()
     where id = $1
     returning *`,
    [id, c.siteKey, c.name, c.isDemo, c.active, JSON.stringify(c.settings), c.allowedOrigins, c.alertEmails,
     c.sheetWebhookUrl, c.monthlyBudgetUsd],
  );
  return res.rows[0] ? toClient(res.rows[0]) : null;
}

export async function deleteClient(db: Db, id: string): Promise<boolean> {
  const res = await db.query("delete from clients where id = $1", [id]);
  return res.rowCount === 1;
}

// AI spend this calendar month (UTC) for one client, in USD.
export async function monthSpend(db: Db, clientId: string): Promise<number> {
  const res = await db.query<{ total: string | null }>(
    `select sum(l.cost_usd) as total
     from llm_calls l join conversations v on v.id = l.conversation_id
     where v.client_id = $1 and l.created_at >= date_trunc('month', now())`,
    [clientId],
  );
  return Number(res.rows[0]?.total ?? 0);
}
