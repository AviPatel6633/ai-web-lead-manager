// Client settings: checks on what the admin page saves, and what the widget sees.
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettings, publicSettings, settingsFromDb } from "../src/clients/settings.js";

describe("quick replies setting", () => {
  it("keeps up to 4 trimmed, non-empty chips", () => {
    const parsed = parseSettings({ quickReplies: [" Prices? ", "", "Opening hours"] });
    expect(parsed).toEqual({ settings: { ...DEFAULT_SETTINGS, quickReplies: ["Prices?", "Opening hours"] } });
  });

  it("refuses more than 4 chips or a chip over 60 characters", () => {
    expect(parseSettings({ quickReplies: ["a", "b", "c", "d", "e"] })).toEqual({
      error: "settings.quickReplies must be a list of at most 4 texts",
    });
    expect(parseSettings({ quickReplies: ["x".repeat(61)] })).toEqual({
      error: "each item in settings.quickReplies must be at most 60 characters",
    });
    expect(parseSettings({ quickReplies: "Prices?" })).toHaveProperty("error");
  });

  it("defaults to none for settings saved before the field existed", () => {
    expect(settingsFromDb({ greeting: "Hi" }).quickReplies).toEqual([]);
  });

  it("is part of the public widget config", () => {
    const s = { ...DEFAULT_SETTINGS, quickReplies: ["Prices?"], faq: "secret" };
    const pub = publicSettings("Acme", false, s);
    expect(pub.quickReplies).toEqual(["Prices?"]);
    expect(JSON.stringify(pub)).not.toContain("secret");
  });
});
