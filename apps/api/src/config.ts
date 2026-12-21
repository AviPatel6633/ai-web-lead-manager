// Settings for the API, read once from the environment.

// apps/api/.env, found from this file's location (src/ or dist/) so it loads
// no matter which folder the server is started from.
const ENV_FILE = new URL("../.env", import.meta.url);

// Loads apps/api/.env into process.env if it exists (Node 24's built-in loader,
// no dotenv needed). Real environment variables win over the file.
export function loadEnvFile(): void {
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (err) {
    // No .env file is fine: use real environment variables and the defaults below.
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export interface Config {
  port: number;
  aiServiceUrl: string;
  // Must be longer than the AI service's worst case (timeout x attempts + backoff, ~61 s), Decision #26.
  aiServiceTimeoutMs: number;
  // PostgreSQL connection string (D10). Required: no default, so a server that forgot
  // it stops at startup instead of quietly trying localhost.
  databaseUrl: string;
  // A chat with no new message for this long ends, and its lead is extracted (4.11).
  conversationIdleMinutes?: number;
  // Bearer token for the internal endpoints (leads list, ending a chat) until
  // sign-in arrives in Phase 7. Empty = those endpoints are off.
  adminToken?: string;
  // UTC hour for the nightly re-scoring batch (4.14); -1 turns it off.
  rescoreHourUtc?: number;
  // Phase 5: where uploaded files are kept, the secret services/ai sends to
  // /api/internal/search, and whether to search before every reply ("always")
  // or let the model decide ("tool", set the same in services/ai/.env).
  uploadDir?: string;
  internalToken?: string;
  knowledgeMode?: "always" | "tool";
  // Redis for the job queue (5.5); empty = the PostgreSQL queue.
  redisUrl?: string;
  // Phase 6: the internal chat page at /api/chat (off in production: anyone could
  // spend your AI budget through it), widget rate limits per minute, and
  // whether the API sits behind a proxy that sets X-Forwarded-For (Caddy).
  devChat?: boolean;
  rateLimitPerIp?: number;
  rateLimitPerSite?: number;
  trustProxy?: boolean;
  // Phase 7: sign-in. Where the dashboard runs (for invite links), how long a
  // sign-in lasts, and whether the session cookie is HTTPS-only (true in production).
  appUrl?: string;
  sessionDays?: number;
  cookieSecure?: boolean;
  // Phase 9: how approved emails are sent (log = recorded, not sent; resend),
  // the From address, and Resend's API key.
  emailProvider?: "log" | "resend";
  emailFrom?: string;
  resendApiKey?: string;
  // 9.8: the HubSpot app's OAuth client, its redirect URL (default
  // <APP_URL>/api/integrations/hubspot/callback), and the key that encrypts
  // CRM tokens at rest (32 bytes as 64 hex characters).
  hubspotClientId?: string;
  hubspotClientSecret?: string;
  hubspotRedirectUri?: string;
  integrationsKey?: string;
  // 10.2 FAQ answer cache: how close in meaning (cosine, 0 to 1) a new first
  // question must be to reuse an answer, and how many days an answer is kept.
  answerCacheMinSimilarity?: number;
  answerCacheDays?: number;
  // 10.3 latency budget (p95 targets, milliseconds).
  latencyBudgetFirstTokenMs?: number;
  latencyBudgetReplyMs?: number;
  // 11.5 alerts: where they are emailed, and the daily AI spend that triggers one.
  alertEmail?: string;
  dailySpendAlertUsd?: number;
  // 11.6: the backup service's status file; the worker alerts when it is old or failed.
  backupStatusFile?: string;
  // 11.8: days a chat is kept after its last message, unless its business sets its own.
  dataRetentionDays?: number;
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number, got "${raw}"`);
  }
  return value;
}

function readUrl(name: string, fallback: string): string {
  const raw = process.env[name] || fallback;
  // "localhost:8000" parses with "localhost:" as the scheme, so check the protocol too.
  const protocol = URL.parse(raw)?.protocol;
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(`${name} must be a full URL like http://localhost:8000, got "${raw}"`);
  }
  return raw.replace(/\/+$/, "");
}

export function readDatabaseUrl(name = "DATABASE_URL"): string {
  const raw = process.env[name];
  if (!raw) {
    throw new Error(
      `${name} is not set. Add it to apps/api/.env (copy the line from .env.example).`,
    );
  }
  const protocol = URL.parse(raw)?.protocol;
  if (protocol !== "postgres:" && protocol !== "postgresql:") {
    // Don't echo the value: it holds a password.
    throw new Error(`${name} must start with postgres:// or postgresql://`);
  }
  return raw;
}

export function loadConfig(): Config {
  return {
    port: readNumber("API_PORT", 4000),
    aiServiceUrl: readUrl("AI_SERVICE_URL", "http://localhost:8000"),
    aiServiceTimeoutMs: readNumber("AI_SERVICE_TIMEOUT_MS", 65_000),
    databaseUrl: readDatabaseUrl(),
    conversationIdleMinutes: readNumber("CONVERSATION_IDLE_MINUTES", 10),
    adminToken: process.env.ADMIN_TOKEN ?? "",
    rescoreHourUtc: process.env.RESCORE_HOUR_UTC === undefined ? 21 : Number(process.env.RESCORE_HOUR_UTC),
    uploadDir: process.env.UPLOAD_DIR || new URL("../uploads", import.meta.url).pathname,
    internalToken: process.env.INTERNAL_TOKEN ?? "",
    knowledgeMode: process.env.KNOWLEDGE_MODE === "tool" ? "tool" : "always",
    redisUrl: process.env.REDIS_URL ?? "",
    devChat: process.env.DEV_CHAT !== "false",
    rateLimitPerIp: readNumber("RATE_LIMIT_PER_IP", 20),
    rateLimitPerSite: readNumber("RATE_LIMIT_PER_SITE", 300),
    trustProxy: process.env.TRUST_PROXY === "true",
    appUrl: (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, ""),
    sessionDays: readNumber("SESSION_DAYS", 30),
    cookieSecure: process.env.COOKIE_SECURE === "true",
    emailProvider: process.env.EMAIL_PROVIDER === "resend" ? "resend" : "log",
    emailFrom: process.env.EMAIL_FROM ?? "",
    resendApiKey: process.env.RESEND_API_KEY ?? "",
    hubspotClientId: process.env.HUBSPOT_CLIENT_ID ?? "",
    hubspotClientSecret: process.env.HUBSPOT_CLIENT_SECRET ?? "",
    hubspotRedirectUri: process.env.HUBSPOT_REDIRECT_URI ?? "",
    integrationsKey: process.env.INTEGRATIONS_KEY ?? "",
    answerCacheMinSimilarity: Math.min(readNumber("ANSWER_CACHE_MIN_SIMILARITY", 0.92), 1),
    answerCacheDays: readNumber("ANSWER_CACHE_DAYS", 7),
    latencyBudgetFirstTokenMs: readNumber("LATENCY_BUDGET_FIRST_TOKEN_MS", 1500),
    latencyBudgetReplyMs: readNumber("LATENCY_BUDGET_REPLY_MS", 4000),
    alertEmail: process.env.ALERT_EMAIL ?? "",
    dailySpendAlertUsd: readNumber("DAILY_SPEND_ALERT_USD", 5),
    backupStatusFile: process.env.BACKUP_STATUS_FILE ?? "",
    dataRetentionDays: readNumber("DATA_RETENTION_DAYS", 365),
  };
}
