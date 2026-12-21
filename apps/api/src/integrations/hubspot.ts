// HubSpot (9.8): connect with OAuth, then every new lead becomes (or updates)
// a HubSpot contact with a note holding the lead's summary.
//
// Set up once in a HubSpot developer account (a free test account works as the
// sandbox): create an app with the scopes below and the redirect URL
// <APP_URL>/api/integrations/hubspot/callback, then put its client id and
// secret in apps/api/.env.
import { createHash, randomBytes } from "node:crypto";
import type { Config } from "../config.js";
import type { Db, Pool } from "../db/pool.js";
import { decrypt, encrypt, parseKey } from "./crypto.js";

export const HUBSPOT_SCOPES = ["oauth", "crm.objects.contacts.read", "crm.objects.contacts.write"];
const AUTH_URL = "https://app.hubspot.com/oauth/authorize";
const API = "https://api.hubapi.com";
// HubSpot's own association type: note -> contact.
const NOTE_TO_CONTACT = 202;

export interface HubSpotDeps {
  config: Config;
  db: Pool;
  fetch: typeof fetch;
}

export function hubspotConfigured(config: Config): boolean {
  return Boolean(config.hubspotClientId && config.hubspotClientSecret && parseKey(config.integrationsKey));
}

export function redirectUri(config: Config): string {
  return config.hubspotRedirectUri || `${config.appUrl}/api/integrations/hubspot/callback`;
}

function key(config: Config): Buffer {
  const k = parseKey(config.integrationsKey);
  if (!k) throw new Error("INTEGRATIONS_KEY must be 32 bytes (64 hex characters)");
  return k;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

// Step 1: a state value tied to this organization and user, valid 10 minutes.
export async function startConnect(db: Db, config: Config, orgId: string, userId: string): Promise<string> {
  const state = randomBytes(24).toString("base64url");
  await db.query(
    "insert into oauth_states (state_hash, org_id, user_id, provider, expires_at) values ($1, $2, $3, 'hubspot', now() + interval '10 minutes')",
    [hash(state), orgId, userId],
  );
  const url = new URL(AUTH_URL);
  url.searchParams.set("client_id", config.hubspotClientId!);
  url.searchParams.set("redirect_uri", redirectUri(config));
  url.searchParams.set("scope", HUBSPOT_SCOPES.join(" "));
  url.searchParams.set("state", state);
  return url.toString();
}

// Step 2: HubSpot sends the browser back with a code. The state must be ours,
// unexpired, and for the same signed-in user; it works once.
export async function finishConnect(deps: HubSpotDeps, state: string, code: string, userId: string): Promise<string> {
  const { config, db } = deps;
  const row = await db.query<{ org_id: string }>(
    "delete from oauth_states where state_hash = $1 and user_id = $2 and provider = 'hubspot' and expires_at > now() returning org_id",
    [hash(state), userId],
  );
  const orgId = row.rows[0]?.org_id;
  if (!orgId) throw new Error("This connection link has expired. Please try again from the dashboard.");
  const tokens = await tokenRequest(deps, {
    grant_type: "authorization_code",
    client_id: config.hubspotClientId!,
    client_secret: config.hubspotClientSecret!,
    redirect_uri: redirectUri(config),
    code,
  });
  const info = await deps.fetch(`${API}/oauth/v1/access-tokens/${encodeURIComponent(tokens.access_token)}`);
  const account = info.ok ? ((await info.json()) as { hub_id?: number }).hub_id : undefined;
  const k = key(config);
  await db.query(
    `insert into integrations (org_id, provider, access_token_enc, refresh_token_enc, expires_at, account_id, connected_by)
     values ($1, 'hubspot', $2, $3, now() + make_interval(secs => $4), $5, $6)
     on conflict (org_id, provider) do update set access_token_enc = excluded.access_token_enc,
       refresh_token_enc = excluded.refresh_token_enc, expires_at = excluded.expires_at,
       account_id = excluded.account_id, connected_by = excluded.connected_by, updated_at = now()`,
    [orgId, encrypt(k, tokens.access_token), encrypt(k, tokens.refresh_token), tokens.expires_in, account ? String(account) : null, userId],
  );
  return orgId;
}

async function tokenRequest(deps: HubSpotDeps, form: Record<string, string>) {
  const res = await deps.fetch(`${API}/oauth/v1/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; message?: string };
  if (!res.ok || !body.access_token || !body.refresh_token) {
    throw new Error(`HubSpot refused the token request (${res.status}): ${body.message ?? "no detail"}`);
  }
  return { access_token: body.access_token, refresh_token: body.refresh_token, expires_in: body.expires_in ?? 1800 };
}

// A valid access token, refreshed when it has under a minute left.
export async function accessToken(deps: HubSpotDeps, orgId: string): Promise<string | null> {
  const { config, db } = deps;
  const row = await db.query<{ access_token_enc: string; refresh_token_enc: string; fresh: boolean }>(
    "select access_token_enc, refresh_token_enc, expires_at > now() + interval '60 seconds' as fresh from integrations where org_id = $1 and provider = 'hubspot'",
    [orgId],
  );
  const r = row.rows[0];
  if (!r) return null;
  const k = key(config);
  if (r.fresh) return decrypt(k, r.access_token_enc);
  const tokens = await tokenRequest(deps, {
    grant_type: "refresh_token",
    client_id: config.hubspotClientId!,
    client_secret: config.hubspotClientSecret!,
    redirect_uri: redirectUri(config),
    refresh_token: decrypt(k, r.refresh_token_enc),
  });
  await db.query(
    `update integrations set access_token_enc = $2, refresh_token_enc = $3, expires_at = now() + make_interval(secs => $4), updated_at = now()
     where org_id = $1 and provider = 'hubspot'`,
    [orgId, encrypt(k, tokens.access_token), encrypt(k, tokens.refresh_token), tokens.expires_in],
  );
  return tokens.access_token;
}

async function hubspot(deps: HubSpotDeps, token: string, method: string, path: string, body?: unknown) {
  const res = await deps.fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new Error(`HubSpot ${method} ${path.split("?")[0]} failed (${res.status}): ${json.message ?? ""}`);
  return json;
}

// HubSpot contact properties from a lead. The visitor gave one name; it goes
// into first name, as HubSpot's own forms do with a single name field.
export function contactProperties(lead: Record<string, any>): Record<string, string> {
  const props: Record<string, string> = { lifecyclestage: "lead" };
  if (lead.email) props.email = lead.email;
  if (lead.name) props.firstname = String(lead.name).slice(0, 100);
  if (lead.company) props.company = String(lead.company).slice(0, 100);
  if (lead.phone) props.phone = String(lead.phone).slice(0, 50);
  return props;
}

// The sync_crm job: create or update the lead's contact, and on first sync add
// a note with what they need. Leads without an email or phone are skipped.
export async function syncLead(deps: HubSpotDeps, leadId: string): Promise<"created" | "updated" | "skipped"> {
  const { db } = deps;
  const lead = (await db.query(
    `select l.id, l.org_id, l.name, l.company, l.email, l.phone, l.need, l.budget, l.timeline, l.score, l.summary, l.crm_id,
            w.name as website
     from leads l join conversations c on c.id = l.conversation_id left join websites w on w.id = c.website_id
     where l.id = $1`,
    [leadId],
  )).rows[0];
  if (!lead || (!lead.email && !lead.phone)) return "skipped";
  const token = await accessToken(deps, lead.org_id);
  if (!token) return "skipped";
  const properties = contactProperties(lead);

  let contactId: string | null = lead.crm_id;
  if (!contactId && lead.email) {
    const found = await hubspot(deps, token, "POST", "/crm/v3/objects/contacts/search", {
      filterGroups: [{ filters: [{ propertyName: "email", operator: "EQ", value: lead.email }] }],
      limit: 1,
    });
    contactId = found.results?.[0]?.id ?? null;
  }
  if (contactId) {
    await hubspot(deps, token, "PATCH", `/crm/v3/objects/contacts/${contactId}`, { properties });
    await db.query("update leads set crm_id = $2 where id = $1", [leadId, contactId]);
    return "updated";
  }
  const made = await hubspot(deps, token, "POST", "/crm/v3/objects/contacts", { properties });
  await db.query("update leads set crm_id = $2 where id = $1", [leadId, made.id]);
  const note = [
    `New lead from the website chat${lead.website ? ` (${lead.website})` : ""}, score ${lead.score}/100.`,
    lead.summary,
    lead.need ? `Need: ${lead.need}` : "",
    lead.budget ? `Budget: ${lead.budget}` : "",
    lead.timeline ? `Timeline: ${lead.timeline}` : "",
  ].filter(Boolean).join("\n");
  await hubspot(deps, token, "POST", "/crm/v3/objects/notes", {
    properties: { hs_note_body: note, hs_timestamp: new Date().toISOString() },
    associations: [{ to: { id: made.id }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: NOTE_TO_CONTACT }] }],
  });
  return "created";
}
