// A/B tests of two chat prompt versions (8.7): which conversations get which
// prompt, and reading the result honestly.

// The same conversation always gets the same variant: a stable hash of its id.
export function assignVariant(conversationId: string, splitB: number): "A" | "B" {
  let h = 2166136261;
  for (const ch of conversationId) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 2 ** 32 < splitB ? "B" : "A";
}

export interface VariantCounts {
  conversations: number;
  qualified: number;
}

export interface AbResult {
  a: VariantCounts & { rate: number | null };
  b: VariantCounts & { rate: number | null };
  // B's rate minus A's, with a 95% confidence interval.
  difference: number | null;
  ci95: [number, number] | null;
  pValue: number | null;
  // How many conversations per variant are needed to see this difference
  // (or a 5-point lift when there is none yet) 80% of the time.
  neededPerVariant: number | null;
  verdict: string;
}

// Standard normal cumulative distribution (Zelen & Severo approximation, error < 1e-7).
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}

// Conversations per variant to detect p1 -> p2 with a two-sided 5% test and 80% power.
export function sampleSizePerVariant(p1: number, p2: number): number {
  const zAlpha = 1.959964;
  const zBeta = 0.841621;
  const pBar = (p1 + p2) / 2;
  const top = zAlpha * Math.sqrt(2 * pBar * (1 - pBar)) + zBeta * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((top * top) / ((p1 - p2) ** 2));
}

// Two-proportion z-test on the qualified-lead rate. The verdict says what can
// and can't be concluded, because a "winner" from 30 chats is noise.
export function readResult(a: VariantCounts, b: VariantCounts, minPerVariant = 100): AbResult {
  const rate = (v: VariantCounts) => (v.conversations ? v.qualified / v.conversations : null);
  const ra = rate(a);
  const rb = rate(b);
  const out: AbResult = {
    a: { ...a, rate: ra }, b: { ...b, rate: rb },
    difference: null, ci95: null, pValue: null, neededPerVariant: null, verdict: "",
  };
  if (ra === null || rb === null) {
    out.verdict = "No conversations in one of the variants yet.";
    return out;
  }
  const diff = rb - ra;
  out.difference = diff;
  const pooled = (a.qualified + b.qualified) / (a.conversations + b.conversations);
  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / a.conversations + 1 / b.conversations));
  const seDiff = Math.sqrt((ra * (1 - ra)) / a.conversations + (rb * (1 - rb)) / b.conversations);
  out.ci95 = [diff - 1.959964 * seDiff, diff + 1.959964 * seDiff];
  out.pValue = sePooled > 0 ? 2 * (1 - normalCdf(Math.abs(diff / sePooled))) : 1;
  const target = Math.abs(diff) >= 0.01 ? rb : Math.min(0.99, ra + 0.05);
  out.neededPerVariant = ra > 0 && ra < 1 ? sampleSizePerVariant(ra, target) : null;
  const small = Math.min(a.conversations, b.conversations);
  if (small < minPerVariant) {
    out.verdict = `Too early: ${small} conversations in the smaller variant, at least ${minPerVariant} are needed before reading anything.`;
  } else if (out.pValue < 0.05) {
    out.verdict = `${diff > 0 ? "B" : "A"} qualifies more leads (p = ${out.pValue.toFixed(3)}). Keep the test running to its planned size before switching, so an early lucky streak doesn't decide it.`;
  } else {
    out.verdict = `No clear difference yet (p = ${out.pValue.toFixed(2)}).${out.neededPerVariant ? ` About ${out.neededPerVariant} conversations per variant would show a difference this size.` : ""}`;
  }
  return out;
}
