// Settings for the API, read once from the environment.
// apps/api/.env is loaded if it exists (Node 24's built-in loader, no dotenv needed).
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on real environment variables and the defaults below.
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

export function loadConfig(): Config {
  return {
    port: readNumber("API_PORT", 4000),
    aiServiceUrl: (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, ""),
    aiServiceTimeoutMs: readNumber("AI_SERVICE_TIMEOUT_MS", 65_000),
  };
}
