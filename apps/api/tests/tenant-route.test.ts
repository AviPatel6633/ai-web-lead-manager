// tenant() sends a dashboard answer only after the transaction commits, so the
// next request always sees what the previous one saved, and a failed COMMIT
// turns into a 503 instead of a success.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import type { Pool } from "../src/db/pool.js";
import { tenant } from "../src/orgs/tenantRoute.js";

const ORG = "00000000-0000-4000-8000-000000000001";

function fakePool(log: string[], commitFails = false): Pool {
  const client = {
    async query(sql: string) {
      if (sql === "commit") {
        await new Promise((r) => setTimeout(r, 30));
        log.push("commit");
        if (commitFails) throw new Error("commit failed");
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return { connect: async () => client } as unknown as Pool;
}

function app(db: Pool, log: string[]) {
  const a = express();
  a.use((_req, res, next) => {
    res.locals.auth = { user: { id: "u" }, org: { id: ORG }, role: "owner" };
    next();
  });
  a.post("/save", tenant(db, async (_req, res) => {
    res.status(201).json({ saved: true });
    log.push("answered");
  }));
  a.delete("/gone", tenant(db, async (_req, res) => {
    res.status(204).end();
  }));
  return a;
}

describe("tenant routes answer after COMMIT", () => {
  it("holds the answer until the transaction has committed", async () => {
    const log: string[] = [];
    const res = await request(app(fakePool(log), log)).post("/save");
    log.push("received");
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ saved: true });
    expect(log).toEqual(["answered", "commit", "received"]);
  });

  it("sends an empty answer too", async () => {
    const log: string[] = [];
    expect((await request(app(fakePool(log), log)).delete("/gone")).status).toBe(204);
  });

  it("answers 503, not the handler's success, when COMMIT fails", async () => {
    const log: string[] = [];
    const res = await request(app(fakePool(log, true), log)).post("/save");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ detail: "Database unavailable" });
  });
});
