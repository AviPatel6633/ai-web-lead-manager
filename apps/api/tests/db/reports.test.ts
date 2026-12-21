// The usage reports (step 2.9) against the six sample chats, whose answers are known.
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrations.js";
import * as q from "../../src/reports/queries.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await freshDatabase("reports");
  await runMigrations(db.pool);
  const seed = await readFile(new URL("../fixtures/sample-chats.sql", import.meta.url), "utf8");
  await db.pool.query(seed);
});

afterAll(async () => {
  await db.drop();
});

describe("usage reports", () => {
  it("cost per conversation, most expensive first, empty chats at 0", async () => {
    const rows = await q.costPerConversation(db.pool);
    expect(rows.map((r) => [r.id.slice(0, 1), r.calls, Number(r.totalCostUsd)])).toEqual([
      ["2", 7, 0.0007105],
      ["1", 4, 0.0002955],
      ["6", 3, 0.0002135],
      ["4", 1, 0.0000535],
      ["3", 1, 0.0000455],
      ["5", 0, 0],
    ]);
  });

  it("cost per task", async () => {
    const rows = await q.costPerTask(db.pool);
    expect(rows.map((r) => [r.task, r.calls, Number(r.totalCostUsd), r.avgInputTokens])).toEqual([
      ["chat", 15, 0.0011785, 537],
      ["summary", 1, 0.00014, 800],
    ]);
  });

  it("average turns", async () => {
    expect(await q.averageTurns(db.pool)).toEqual({ avgVisitorMessages: "2.83", avgMessages: "5.33" });
  });

  it("the three longest chats with their first visitor message", async () => {
    const rows = await q.longestChats(db.pool);
    expect(rows.map((r) => [r.messages, r.title])).toEqual([
      [12, "We run two dental clinics and want online booking."],
      [8, "Hi, I sell handmade candles and need an online shop."],
      [6, "Can you build a QR menu for my restaurant?"],
    ]);
  });

  it("visitors still waiting for an answer, oldest first", async () => {
    const rows = await q.visitorsWaiting(db.pool);
    expect(rows.map((r) => r.waitingMessage)).toEqual(["A 5-page site for my bakery.", "Hello?"]);
  });

  it("cost per UTC day", async () => {
    const rows = await q.costPerDay(db.pool);
    expect(rows.map((r) => [r.day, r.chats, r.calls, Number(r.totalCostUsd)])).toEqual([
      ["2026-12-06", 3, 12, 0.0010515],
      ["2026-12-07", 2, 4, 0.000267],
    ]);
  });
});
