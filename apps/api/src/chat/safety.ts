// Guardrail flags from the AI service (Phase 6), checked before they are saved
// to safety_events (the table's check constraint lists the same kinds).
export interface SafetyFlag {
  kind: string;
  detail?: Record<string, unknown>;
}

const SAFETY_KINDS = new Set(["input_flagged", "output_flagged", "injection", "indirect_injection", "invented_price", "off_topic", "unknown_link"]);

export function safetyFlags(raw: unknown): SafetyFlag[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (f): f is SafetyFlag => typeof f === "object" && f !== null && SAFETY_KINDS.has((f as SafetyFlag).kind),
  );
}
