// withTransaction against a real PostgreSQL (needs docker compose up -d).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "../../src/db/transaction.js";
import { freshDatabase, type TestDatabase } from "./helpers.js";

let db: TestDatabase;

beforeAll(async () => {
  db = await freshDatabase("transaction");
  await db.pool.query("create table t (x int not null)");
});

afterAll(async () => {
  await db.drop();
});

async function values(): Promise<number[]> {
  const res = await db.pool.query<{ x: number }>("select x from t order by x");
  return res.rows.map((r) => r.x);
}

describe("withTransaction", () => {
  it("saves everything when the work succeeds, and returns its result", async () => {
    const result = await withTransaction(db.pool, async (client) => {
      await client.query("insert into t values (1)");
      await client.query("insert into t values (2)");
      return "done";
    });
    expect(result).toBe("done");
    expect(await values()).toEqual([1, 2]);
  });

  it("saves nothing when the work fails, and passes the error on", async () => {
    await db.pool.query("delete from t");
    await expect(
      withTransaction(db.pool, async (client) => {
        await client.query("insert into t values (3)");
        await client.query("insert into t values (null)"); // NOT NULL: 23502
      }),
    ).rejects.toMatchObject({ code: "23502" });
    expect(await values()).toEqual([]);
  });
});
