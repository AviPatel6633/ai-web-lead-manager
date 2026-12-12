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
  // Everything below is optional, with safe defaults, so tests can leave it out.
  // Bearer token for /api/admin. Unset = the admin API is switched off.
  adminToken?: string;
  // Folder with the built web app (apps/web/dist): widget.js, /admin, /demo.
  staticDir?: string;
  // Behind a reverse proxy (Caddy in production), trust X-Forwarded-For for visitor IPs.
  trustProxy?: boolean;
  // Rate limits for the public widget (6.5): per visitor IP and per site key.
  rateLimitPerIp?: { max: number; windowMs: number };
  rateLimitPerSite?: { max: number; windowMs: number };
  // Email alerts over SMTP. Unset host = alerts are logged, not sent.
  smtp?: { host: string; port: number; secure: boolean; user: string; pass: string; from: string };
  // The public address of this server, used for links in alert emails.
  publicUrl?: string;
  // The dev chat page's /api/chat (no client, no budget). Off in production.
  devChat?: boolean;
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

function readSmtp(): Config["smtp"] {
  const host = process.env.SMTP_HOST;
  if (!host) return undefined;
  const user = process.env.SMTP_USER ?? "";
  return {
    host,
    port: readNumber("SMTP_PORT", 587),
    secure: process.env.SMTP_SECURE === "true",
    user,
    pass: process.env.SMTP_PASS ?? "",
    from: process.env.ALERT_FROM || user,
  };
}

export function loadConfig(): Config {
  const adminToken = process.env.ADMIN_TOKEN || undefined;
  if (adminToken !== undefined && adminToken.length < 16) {
    throw new Error("ADMIN_TOKEN must be at least 16 characters (use a long random string)");
  }
  return {
    port: readNumber("API_PORT", 4000),
    aiServiceUrl: readUrl("AI_SERVICE_URL", "http://localhost:8000"),
    aiServiceTimeoutMs: readNumber("AI_SERVICE_TIMEOUT_MS", 65_000),
    databaseUrl: readDatabaseUrl(),
    adminToken,
    staticDir: process.env.STATIC_DIR || undefined,
    trustProxy: process.env.TRUST_PROXY === "true",
    rateLimitPerIp: {
      max: readNumber("RATE_LIMIT_PER_IP", 30),
      windowMs: readNumber("RATE_LIMIT_WINDOW_MS", 10 * 60_000),
    },
    rateLimitPerSite: {
      max: readNumber("RATE_LIMIT_PER_SITE", 600),
      windowMs: 60 * 60_000,
    },
    smtp: readSmtp(),
    publicUrl: process.env.PUBLIC_URL ? readUrl("PUBLIC_URL", "") : undefined,
    devChat: process.env.DEV_CHAT !== "false",
  };
}
