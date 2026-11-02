import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the defaults when nothing is set", () => {
    vi.stubEnv("API_PORT", "");
    vi.stubEnv("AI_SERVICE_URL", "");
    vi.stubEnv("AI_SERVICE_TIMEOUT_MS", "");

    expect(loadConfig()).toEqual({
      port: 4000,
      aiServiceUrl: "http://localhost:8000",
      aiServiceTimeoutMs: 65_000,
    });
  });

  it("reads values and strips a trailing slash from the URL", () => {
    vi.stubEnv("API_PORT", "4100");
    vi.stubEnv("AI_SERVICE_URL", "http://127.0.0.1:9000/");
    vi.stubEnv("AI_SERVICE_TIMEOUT_MS", "70000");

    expect(loadConfig()).toEqual({
      port: 4100,
      aiServiceUrl: "http://127.0.0.1:9000",
      aiServiceTimeoutMs: 70_000,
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
});
