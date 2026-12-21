import { describe, expect, it } from "vitest";
import { installRedactingConsole, redact } from "../src/security/redact.js";

describe("redact (6.9)", () => {
  it("masks emails, phone numbers and PAN-style ids, but keeps prices and short numbers", () => {
    const out = redact("Asha asha@candle.co, +91 98765 43210, PAN ABCDE1234F, budget Rs 2,00,000, order 12345");
    expect(out).toBe("Asha [email], [number], PAN [id], budget Rs 2,00,000, order 12345");
  });

  it("redacts every console line after formatting", () => {
    const lines: string[] = [];
    const fake = { log: (s: string) => lines.push(s), info: () => {}, warn: () => {}, error: (s: string) => lines.push(s), debug: () => {} };
    installRedactingConsole(fake as unknown as Console);
    fake.error("AI body:", { reply: "mail me at a@b.co" });
    fake.log("call %s", "9876543210");
    expect(lines).toEqual(["AI body: { reply: 'mail me at a@b.co' }".replace("a@b.co", "[email]"), "call [number]"]);
  });
});
