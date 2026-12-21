// Helpers for the database tests (tests/db/). They need PostgreSQL running
// (docker compose up -d locally; a service container in CI).
//
// Each test file works in its own throwaway database, made fresh on the same
// server as DATABASE_URL (or TEST_DATABASE_URL, if set). Your dev data in
// "leadmanager" is never touched, and test files can run in parallel.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvFile, readDatabaseUrl } from "../../src/config.js";
import { createPool, describeConnectionError, type Pool } from "../../src/db/pool.js";

function serverUrl(): string {
  loadEnvFile();
  return readDatabaseUrl(process.env.TEST_DATABASE_URL ? "TEST_DATABASE_URL" : "DATABASE_URL");
}

export interface TestDatabase {
  pool: Pool;
  // Closes the pool and deletes the database.
  drop(): Promise<void>;
}

// Creates (or re-creates) the database <name>_test_<suffix>, empty.
export async function freshDatabase(suffix: string): Promise<TestDatabase> {
  const url = serverUrl();
  const parsed = new URL(url);
  const name = `${parsed.pathname.slice(1) || "postgres"}_test_${suffix}`;
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`unsafe test database name: ${name}`);

  const admin = createPool(url);
  const recreate = async (create: boolean) => {
    // WITH (FORCE) closes connections a crashed earlier run left open.
    await admin.query(`drop database if exists ${name} with (force)`);
    if (create) await admin.query(`create database ${name}`);
  };
  try {
    await recreate(true);
  } catch (err) {
    await admin.end();
    throw new Error(describeConnectionError(err, url), { cause: err });
  }

  parsed.pathname = `/${name}`;
  const pool = createPool(parsed.toString());
  return {
    pool,
    async drop() {
      await pool.end();
      await recreate(false);
      await admin.end();
    },
  };
}

// Writes migration files into a new temporary folder and returns its path.
export async function migrationsDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "migrations-"));
  for (const [name, sql] of Object.entries(files)) {
    await writeFile(join(dir, name), sql);
  }
  return dir;
}
