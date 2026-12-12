// The migration runner against a real PostgreSQL (needs docker compose up -d).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrationStatus, runMigrations } from "../../src/db/migrations.js";
import type { Pool } from "../../src/db/pool.js";
import { freshDatabase, migrationsDir, type TestDatabase } from "./helpers.js";

let db: TestDatabase;
let pool: Pool;

beforeEach(async () => {
  db = await freshDatabase("migrations");
  pool = db.pool;
});

afterEach(async () => {
  await db.drop();
});

async function tables(): Promise<string[]> {
  const res = await pool.query<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public' order by 1",
  );
  return res.rows.map((r) => r.table_name);
}

describe("the repo's migrations", () => {
  it("run on an empty database, once", async () => {
    expect(await runMigrations(pool)).toContain("001_create_chat_tables.sql");
    expect(await tables()).toEqual([
      "alerts", "clients", "conversations", "leads", "llm_calls", "messages", "schema_migrations",
    ]);
    expect((await migrationStatus(pool)).pending).toEqual([]);

    // A second run finds nothing to do.
    expect(await runMigrations(pool)).toEqual([]);
  });
});

describe("runMigrations", () => {
  it("runs only the pending files, in order, and records them", async () => {
    const dir = await migrationsDir({ "001_a.sql": "create table a (x int);" });
    expect(await runMigrations(pool, dir)).toEqual(["001_a.sql"]);

    await writeFile(join(dir, "002_b.sql"), "create table b (x int);");
    expect(await migrationStatus(pool, dir)).toEqual({ applied: ["001_a.sql"], pending: ["002_b.sql"] });
    expect(await runMigrations(pool, dir)).toEqual(["002_b.sql"]);

    const recorded = await pool.query("select name from schema_migrations order by name");
    expect(recorded.rows.map((r) => r.name)).toEqual(["001_a.sql", "002_b.sql"]);
  });

  it("rolls back a failing file completely and doesn't record it", async () => {
    const dir = await migrationsDir({
      "001_a.sql": "create table a (x int);",
      // The first statement works, the second fails: neither may stay.
      "002_b.sql": "create table b (x int);\ninsert into no_such_table values (1);",
    });

    await expect(runMigrations(pool, dir)).rejects.toThrow(
      '002_b.sql failed and was rolled back: relation "no_such_table" does not exist',
    );
    expect(await tables()).toEqual(["a", "schema_migrations"]);
    expect((await migrationStatus(pool, dir)).pending).toEqual(["002_b.sql"]);
  });

  it("stops if a migration changed after it ran", async () => {
    const dir = await migrationsDir({ "001_a.sql": "create table a (x int);" });
    await runMigrations(pool, dir);
    await writeFile(join(dir, "001_a.sql"), "create table a (x bigint);");

    await expect(migrationStatus(pool, dir)).rejects.toThrow("001_a.sql changed after it ran");
    await expect(runMigrations(pool, dir)).rejects.toThrow("001_a.sql changed after it ran");
  });

  it("stops if the database ran a migration this folder doesn't have", async () => {
    await runMigrations(pool, await migrationsDir({ "001_a.sql": "create table a (x int);" }));
    const olderBranch = await migrationsDir({});

    await expect(migrationStatus(pool, olderBranch)).rejects.toThrow("there is no such file");
  });

  it("lets only one of two runners at the same time do the work", async () => {
    const dir = await migrationsDir({ "001_a.sql": "create table a (x int); select pg_sleep(0.3);" });

    const [first, second] = await Promise.all([runMigrations(pool, dir), runMigrations(pool, dir)]);

    expect([...first, ...second]).toEqual(["001_a.sql"]);
  });

  it("reports an empty database as all pending, without creating anything", async () => {
    const dir = await migrationsDir({ "001_a.sql": "create table a (x int);" });

    expect(await migrationStatus(pool, dir)).toEqual({ applied: [], pending: ["001_a.sql"] });
    expect(await tables()).toEqual([]);
  });
});
