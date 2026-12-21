// Websites and their public site keys (6.2).
import { randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "../db/pool.js";
import { DEFAULT_ORG_ID } from "../orgs/constants.js";

type Db = Pool | PoolClient;

// What the widget and the bot can be told per website. Unknown keys are dropped.
export interface WebsiteSettings {
  assistantName?: string;
  greeting?: string;
  quickReplies?: string[];
  primaryColor?: string;
  launcherText?: string;
  privacyNote?: string;
  privacyUrl?: string;
  // Bot behaviour (7.5 adds them per organization too).
  tone?: string;
  questions?: string[];
  products?: string;
  fallbackContact?: string;
}

export interface Website {
  id: string;
  name: string;
  site_key: string;
  allowed_origins: string[];
  settings: WebsiteSettings;
  active: boolean;
  is_demo: boolean;
  org_id?: string | null;
}

export const TEXT = (max: number) => (v: unknown) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
export const LIST = (n: number, max: number) => (v: unknown) =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, n).map((x: string) => x.trim().slice(0, max)) : undefined;
const RULES: Record<keyof WebsiteSettings, (v: unknown) => unknown> = {
  assistantName: TEXT(40),
  greeting: TEXT(300),
  quickReplies: LIST(4, 60),
  primaryColor: (v) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : undefined),
  launcherText: TEXT(40),
  privacyNote: TEXT(300),
  privacyUrl: (v) => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 300) : undefined),
  tone: TEXT(200),
  questions: LIST(10, 200),
  products: TEXT(2000),
  fallbackContact: TEXT(200),
};

export function cleanSettings(input: unknown): WebsiteSettings {
  const out: Record<string, unknown> = {};
  if (typeof input !== "object" || input === null) return out;
  for (const [key, rule] of Object.entries(RULES)) {
    const value = rule((input as Record<string, unknown>)[key]);
    if (value !== undefined && value !== "") out[key] = value;
  }
  return out as WebsiteSettings;
}

export function cleanOrigins(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const out: string[] = [];
  for (const o of input) {
    const parsed = typeof o === "string" ? URL.parse(o) : null;
    if (!parsed || !["http:", "https:"].includes(parsed.protocol)) return null;
    out.push(parsed.origin);
  }
  return [...new Set(out)];
}

export function newSiteKey(): string {
  return `site_${randomBytes(12).toString("hex")}`;
}

export async function createWebsite(
  db: Db,
  w: { name: string; allowedOrigins: string[]; settings: WebsiteSettings; isDemo?: boolean; orgId?: string | null },
): Promise<Website> {
  const res = await db.query<Website>(
    `insert into websites (name, site_key, allowed_origins, settings, is_demo, org_id)
     values ($1, $2, $3, $4, $5, $6) returning *`,
    [w.name, newSiteKey(), w.allowedOrigins, JSON.stringify(w.settings), w.isDemo ?? false, w.orgId ?? DEFAULT_ORG_ID],
  );
  return res.rows[0]!;
}

export async function websiteByKey(db: Db, siteKey: string): Promise<Website | null> {
  const res = await db.query<Website>("select * from websites where site_key = $1", [siteKey]);
  return res.rows[0] ?? null;
}

// All websites (ADMIN_TOKEN, super-admin), or one organization's.
export async function listWebsites(db: Db, orgId?: string): Promise<Website[]> {
  if (orgId) return (await db.query<Website>("select * from websites where org_id = $1 order by created_at desc", [orgId])).rows;
  return (await db.query<Website>("select * from websites order by created_at desc")).rows;
}

export async function updateWebsite(
  db: Db,
  id: string,
  patch: { name?: string; allowedOrigins?: string[]; settings?: WebsiteSettings; active?: boolean },
): Promise<Website | null> {
  const res = await db.query<Website>(
    `update websites set
       name = coalesce($2, name),
       allowed_origins = coalesce($3, allowed_origins),
       settings = coalesce($4, settings),
       active = coalesce($5, active),
       updated_at = now()
     where id::text = $1 returning *`,
    [id, patch.name ?? null, patch.allowedOrigins ?? null, patch.settings ? JSON.stringify(patch.settings) : null, patch.active ?? null],
  );
  return res.rows[0] ?? null;
}
