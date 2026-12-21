import { describe, expect, it } from "vitest";
import { toCsv } from "../src/export-csv.js";

describe("toCsv (8.8)", () => {
  it("quotes commas, quotes and newlines, and writes dates as ISO", () => {
    const csv = toCsv([{ a: 1, b: 'say "hi", ok', c: null, d: new Date("2026-12-21T00:00:00Z"), e: { x: 1 } }]);
    expect(csv).toBe('a,b,c,d,e\n1,"say ""hi"", ok",,2026-12-21T00:00:00.000Z,"{""x"":1}"\n');
    expect(toCsv([])).toBe("");
  });
});
