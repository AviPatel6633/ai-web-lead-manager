// A client's chat settings: what the owner edits in the admin page, checked here
// before it is saved, and split into what the browser may see and what only the
// AI service needs.

export interface ClientSettings {
  assistantName: string;
  tone: string;
  description: string;
  questions: string[];
  // Starter questions shown as tappable chips under the greeting.
  quickReplies: string[];
  faq: string;
  callToAction: string;
  greeting: string;
  primaryColor: string;
  launcherText: string;
  privacyNote: string;
  privacyUrl: string;
  // Shown when the chat is paused (budget reached, inactive) so leads aren't lost.
  fallbackContact: string;
}

export const DEFAULT_SETTINGS: ClientSettings = {
  assistantName: "Assistant",
  tone: "friendly and professional",
  description: "",
  questions: [],
  quickReplies: [],
  faq: "",
  callToAction: "",
  greeting: "Hi! How can I help you today?",
  primaryColor: "#0f766e",
  launcherText: "Chat with us",
  privacyNote: "This chat is answered by AI. What you type is saved so our team can follow up.",
  privacyUrl: "",
  fallbackContact: "",
};

const LIMITS: Record<keyof ClientSettings, number> = {
  assistantName: 100,
  tone: 300,
  description: 2_000,
  questions: 300, // per question
  quickReplies: 60, // per chip
  faq: 30_000,
  callToAction: 500,
  greeting: 500,
  primaryColor: 7,
  launcherText: 40,
  privacyNote: 500,
  privacyUrl: 500,
  fallbackContact: 300,
};

const LIST_MAX = { questions: 15, quickReplies: 4 } as const;

const COLOR = /^#[0-9a-f]{6}$/i;

// Merges `input` over `base`, checking every field. Unknown fields are ignored.
export function parseSettings(
  input: unknown,
  base: ClientSettings = DEFAULT_SETTINGS,
): { settings: ClientSettings } | { error: string } {
  if (input === undefined || input === null) return { settings: { ...base } };
  if (typeof input !== "object" || Array.isArray(input)) return { error: "settings must be an object" };
  const raw = input as Record<string, unknown>;
  const out: ClientSettings = { ...base };
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ClientSettings)[]) {
    if (!(key in raw)) continue;
    const value = raw[key];
    if (key === "questions" || key === "quickReplies") {
      const max = LIST_MAX[key];
      if (!Array.isArray(value) || value.length > max || !value.every((q) => typeof q === "string")) {
        return { error: `settings.${key} must be a list of at most ${max} texts` };
      }
      const items = (value as string[]).map((q) => q.trim()).filter(Boolean);
      if (items.some((q) => q.length > LIMITS[key])) {
        return { error: `each item in settings.${key} must be at most ${LIMITS[key]} characters` };
      }
      out[key] = items;
      continue;
    }
    if (typeof value !== "string") return { error: `settings.${key} must be text` };
    const text = value.trim();
    if (text.length > LIMITS[key]) return { error: `settings.${key} must be at most ${LIMITS[key]} characters` };
    if (key === "primaryColor" && !COLOR.test(text)) return { error: "settings.primaryColor must look like #0f766e" };
    if (key === "privacyUrl" && text && !/^https?:\/\//.test(text)) {
      return { error: "settings.privacyUrl must start with https://" };
    }
    out[key] = text;
  }
  return { settings: out };
}

// Settings as saved (jsonb) may be partial or from an older version: fill in defaults.
export function settingsFromDb(value: unknown): ClientSettings {
  const parsed = parseSettings(value);
  return "settings" in parsed ? parsed.settings : { ...DEFAULT_SETTINGS };
}

// What the widget in a visitor's browser may see. No FAQ, no prompt settings.
export function publicSettings(name: string, isDemo: boolean, s: ClientSettings) {
  return {
    name,
    isDemo,
    assistantName: s.assistantName,
    greeting: s.greeting,
    quickReplies: s.quickReplies,
    primaryColor: s.primaryColor,
    launcherText: s.launcherText,
    privacyNote: s.privacyNote,
    privacyUrl: s.privacyUrl,
  };
}

// The profile the AI service builds the system prompt from (services/ai ClientProfile).
export function aiProfile(name: string, s: ClientSettings) {
  return {
    business_name: name,
    assistant_name: s.assistantName,
    tone: s.tone,
    description: s.description,
    questions: s.questions,
    faq: s.faq,
    call_to_action: s.callToAction,
  };
}
