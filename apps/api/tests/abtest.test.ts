// A/B test statistics (8.7). No database needed.
import { describe, expect, it } from "vitest";
import { assignVariant, normalCdf, readResult, sampleSizePerVariant } from "../src/analytics/abtest.js";

describe("A/B tests", () => {
  it("gives a conversation the same variant every time, close to the split overall", () => {
    const id = "6f1c2a8e-3b4d-4c5e-9f60-718293a4b5c6";
    expect(assignVariant(id, 0.5)).toBe(assignVariant(id, 0.5));
    let b = 0;
    for (let i = 0; i < 4000; i++) if (assignVariant(`conv-${i}-${i * 7919}`, 0.3) === "B") b++;
    expect(b / 4000).toBeGreaterThan(0.27);
    expect(b / 4000).toBeLessThan(0.33);
  });

  it("uses a correct normal distribution", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 4);
  });

  it("knows the sample size for 10% -> 15% (about 686 per variant)", () => {
    expect(sampleSizePerVariant(0.1, 0.15)).toBeGreaterThan(670);
    expect(sampleSizePerVariant(0.1, 0.15)).toBeLessThan(700);
  });

  it("refuses to call a winner on a small test", () => {
    const r = readResult({ conversations: 20, qualified: 2 }, { conversations: 20, qualified: 8 });
    expect(r.verdict).toMatch(/^Too early/);
    expect(r.difference).toBeCloseTo(0.3);
  });

  it("reads a clear difference with its confidence interval", () => {
    const r = readResult({ conversations: 1000, qualified: 100 }, { conversations: 1000, qualified: 150 });
    expect(r.pValue!).toBeLessThan(0.01);
    expect(r.ci95![0]).toBeGreaterThan(0.02);
    expect(r.ci95![1]).toBeLessThan(0.08);
    expect(r.verdict).toMatch(/^B qualifies more leads/);
  });

  it("says no clear difference when there is none, with the size it would take", () => {
    const r = readResult({ conversations: 300, qualified: 30 }, { conversations: 300, qualified: 33 });
    expect(r.pValue!).toBeGreaterThan(0.5);
    expect(r.verdict).toMatch(/^No clear difference yet/);
    expect(r.neededPerVariant).toBeGreaterThan(500);
  });
});
