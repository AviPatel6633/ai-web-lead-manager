// Checks the body of POST/PUT /api/admin/clients.
import { parseSettings, type ClientSettings } from "./settings.js";
import type { Client, ClientInput } from "./repository.js";

const SITE_KEY = /^[a-z0-9][a-z0-9-]{2,62}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function originOf(raw: string): string | null {
  const url = URL.parse(raw.trim());
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  return url.origin;
}

export function parseClientInput(
  body: unknown,
  existing: Client | null,
  makeSiteKey: (name: string) => string,
): { input: ClientInput } | { error: string } {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : existing?.name;
  if (!name) return { error: "name is required" };
  if (name.length > 200) return { error: "name must be at most 200 characters" };

  let siteKey = existing?.siteKey ?? makeSiteKey(name);
  if (b.siteKey !== undefined && b.siteKey !== "") {
    if (typeof b.siteKey !== "string" || !SITE_KEY.test(b.siteKey)) {
      return { error: "siteKey: 3-63 lowercase letters, digits or dashes" };
    }
    siteKey = b.siteKey;
  }

  const settings = parseSettings(b.settings, existing?.settings as ClientSettings | undefined);
  if ("error" in settings) return settings;

  const list = (key: string, fallback: string[]): string[] | { error: string } => {
    const v = b[key];
    if (v === undefined) return fallback;
    const items = typeof v === "string" ? v.split(/[\n,]/) : v;
    if (!Array.isArray(items) || !items.every((x) => typeof x === "string")) return { error: `${key} must be a list` };
    return (items as string[]).map((x) => x.trim()).filter(Boolean);
  };

  const originsRaw = list("allowedOrigins", existing?.allowedOrigins ?? []);
  if ("error" in originsRaw) return originsRaw;
  const allowedOrigins: string[] = [];
  for (const o of originsRaw) {
    const origin = originOf(o);
    if (!origin) return { error: `allowedOrigins: "${o}" is not a website address like https://example.com` };
    allowedOrigins.push(origin);
  }

  const alertEmails = list("alertEmails", existing?.alertEmails ?? []);
  if ("error" in alertEmails) return alertEmails;
  const bad = alertEmails.find((e) => !EMAIL.test(e));
  if (bad) return { error: `alertEmails: "${bad}" is not an email address` };
  if (alertEmails.length > 10) return { error: "alertEmails: at most 10" };

  let sheetWebhookUrl = existing?.sheetWebhookUrl ?? null;
  if (b.sheetWebhookUrl !== undefined) {
    if (b.sheetWebhookUrl === null || b.sheetWebhookUrl === "") sheetWebhookUrl = null;
    else if (typeof b.sheetWebhookUrl !== "string" || !/^https:\/\//.test(b.sheetWebhookUrl)) {
      return { error: "sheetWebhookUrl must start with https://" };
    } else sheetWebhookUrl = b.sheetWebhookUrl.trim();
  }

  let monthlyBudgetUsd = existing?.monthlyBudgetUsd ?? 20;
  if (b.monthlyBudgetUsd !== undefined) {
    const n = Number(b.monthlyBudgetUsd);
    if (!Number.isFinite(n) || n < 0 || n > 10_000) return { error: "monthlyBudgetUsd must be between 0 and 10000" };
    monthlyBudgetUsd = Math.round(n * 100) / 100;
  }

  const bool = (key: string, fallback: boolean) => (typeof b[key] === "boolean" ? (b[key] as boolean) : fallback);

  return {
    input: {
      siteKey,
      name,
      isDemo: bool("isDemo", existing?.isDemo ?? false),
      active: bool("active", existing?.active ?? true),
      settings: settings.settings,
      allowedOrigins,
      alertEmails,
      sheetWebhookUrl,
      monthlyBudgetUsd,
    },
  };
}
