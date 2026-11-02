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

export function loadConfig(): Config {
  return {
    port: readNumber("API_PORT", 4000),
    aiServiceUrl: readUrl("AI_SERVICE_URL", "http://localhost:8000"),
    aiServiceTimeoutMs: readNumber("AI_SERVICE_TIMEOUT_MS", 65_000),
  };
}
