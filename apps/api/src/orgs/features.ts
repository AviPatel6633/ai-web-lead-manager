// Feature flags per organization (7.7). The super-admin turns them on or off;
// an organization without a setting gets the default here.
export const FEATURES = {
  knowledge: { default: true, label: "Knowledge base answers" },
  attachments: { default: true, label: "Visitors can attach pictures and PDFs" },
  abTests: { default: false, label: "A/B tests of prompt versions" },
  agent: { default: false, label: "Agent actions (booking, follow-ups)" },
  webhooks: { default: false, label: "Webhooks for new leads" },
  crm: { default: false, label: "CRM sync" },
  answerCache: { default: false, label: "Reuse answers to repeated first questions (FAQ cache)" },
} as const;

export type Feature = keyof typeof FEATURES;

export function featureOn(features: Record<string, unknown> | null | undefined, name: Feature): boolean {
  const value = features?.[name];
  return typeof value === "boolean" ? value : FEATURES[name].default;
}

// Every flag with its value for one organization (dashboard and super-admin panel).
export function allFeatures(features: Record<string, unknown> | null | undefined): Record<Feature, boolean> {
  return Object.fromEntries((Object.keys(FEATURES) as Feature[]).map((f) => [f, featureOn(features, f)])) as Record<Feature, boolean>;
}

// Keeps only known flags with true/false values.
export function cleanFeatures(input: unknown): Partial<Record<Feature, boolean>> {
  const out: Partial<Record<Feature, boolean>> = {};
  if (typeof input !== "object" || input === null) return out;
  for (const [k, v] of Object.entries(input)) if (k in FEATURES && typeof v === "boolean") out[k as Feature] = v;
  return out;
}
