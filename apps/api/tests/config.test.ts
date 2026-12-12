import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";

const DB_URL = "postgres://user:secret@localhost:5432/app";

describe("loadConfig", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", DB_URL);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the defaults when nothing is set", () => {
    vi.stubEnv("API_PORT", "");
    vi.stubEnv("AI_SERVICE_URL", "");
    vi.stubEnv("AI_SERVICE_TIMEOUT_MS", "");

    expect(loadConfig()).toMatchObject({
      port: 4000,
      aiServiceUrl: "http://localhost:8000",
      aiServiceTimeoutMs: 65_000,
      databaseUrl: DB_URL,
    });
  });

  it("reads values and strips a trailing slash from the URL", () => {
    vi.stubEnv("API_PORT", "4100");
    vi.stubEnv("AI_SERVICE_URL", "http://127.0.0.1:9000/");
    vi.stubEnv("AI_SERVICE_TIMEOUT_MS", "70000");

    expect(loadConfig()).toMatchObject({
      port: 4100,
      aiServiceUrl: "http://127.0.0.1:9000",
      aiServiceTimeoutMs: 70_000,
      databaseUrl: DB_URL,
    });
  });

  it("rejects a bad number", () => {
    vi.stubEnv("AI_SERVICE_TIMEOUT_MS", "65s");

    expect(() => loadConfig()).toThrow('AI_SERVICE_TIMEOUT_MS must be a positive number, got "65s"');
  });

  it("rejects a URL without a scheme", () => {
    vi.stubEnv("AI_SERVICE_URL", "localhost:8000");

    expect(() => loadConfig()).toThrow("AI_SERVICE_URL must be a full URL");
  });

  it("requires DATABASE_URL, and says where to put it", () => {
    vi.stubEnv("DATABASE_URL", "");

    expect(() => loadConfig()).toThrow("DATABASE_URL is not set. Add it to apps/api/.env");
  });

  it("rejects a DATABASE_URL that isn't postgres://, without printing the password", () => {
    vi.stubEnv("DATABASE_URL", "mysql://user:secret@localhost/app");

    expect(() => loadConfig()).toThrow("DATABASE_URL must start with postgres://");
    expect(() => loadConfig()).not.toThrow("secret");
  });

  it("leaves admin and SMTP off by default", () => {
    vi.stubEnv("ADMIN_TOKEN", "");
    vi.stubEnv("SMTP_HOST", "");
    const config = loadConfig();
    expect(config.adminToken).toBeUndefined();
    expect(config.smtp).toBeUndefined();
  });

  it("rejects a short ADMIN_TOKEN", () => {
    vi.stubEnv("ADMIN_TOKEN", "secret");
    expect(() => loadConfig()).toThrow("ADMIN_TOKEN must be at least 16 characters");
  });

  it("reads SMTP settings and uses the user as sender by default", () => {
    vi.stubEnv("SMTP_HOST", "smtp.example.com");
    vi.stubEnv("SMTP_USER", "alerts@example.com");
    vi.stubEnv("ALERT_FROM", "");
    expect(loadConfig().smtp).toMatchObject({ host: "smtp.example.com", port: 587, from: "alerts@example.com" });
  });
});
