// The migration runner (D11): numbered SQL files in apps/api/migrations,
// run in order, each inside its own transaction, and recorded in schema_migrations.
//
// Rules it enforces:
// - File names are NNN_snake_case.sql (001_create_chat_tables.sql). Anything else
//   ending in .sql is an error, so a typo can't make a migration silently skip.
// - A file must not contain BEGIN, COMMIT or ROLLBACK: the runner owns the transaction.
// - A migration that already ran must not change. Each file's SHA-256 is stored;
//   if it differs later, the runner and the startup check stop and say which file.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Pool, PoolClient } from "./pool.js";

// apps/api/migrations, found from this file (src/db/ or dist/db/), not the current folder.
export const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

const NAME_PATTERN = /^(\d{3})_[a-z0-9_]+\.sql$/;
// A whole statement at the start of a line, so the header comment "No BEGIN or COMMIT"
// is fine, and so is a PL/pgSQL function body ("BEGIN" with no semicolon, "END;").
const TRANSACTION_STATEMENT = /^\s*(begin|commit|rollback|start\s+transaction)\s*;/im;
// Any number works; it only has to be the same for every runner of this app.
const LOCK_KEY = 2_003_001;

export interface MigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationStatus {
  applied: string[];
  pending: string[];
}

export class MigrationError extends Error {
  override name = "MigrationError";
}

export async function readMigrationFiles(dir: string = MIGRATIONS_DIR): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const seen = new Map<string, string>();
  const files: MigrationFile[] = [];
  for (const name of names) {
    const match = NAME_PATTERN.exec(name);
    if (!match) {
      throw new MigrationError(
        `${name}: migration names look like 001_create_chat_tables.sql (3 digits, then lowercase words joined by _)`,
      );
    }
    const number = match[1]!;
    const other = seen.get(number);
    if (other) throw new MigrationError(`${other} and ${name} have the same number ${number}`);
    seen.set(number, name);

    // Same checksum on Windows and Linux, even if a file was saved with CRLF endings.
    const sql = (await readFile(`${dir}/${name}`, "utf8")).replace(/\r\n/g, "\n");
    if (TRANSACTION_STATEMENT.test(sql)) {
      throw new MigrationError(
        `${name} contains BEGIN, COMMIT or ROLLBACK. Remove it: the runner wraps each file in a transaction.`,
      );
    }
    files.push({ name, sql, checksum: createHash("sha256").update(sql).digest("hex") });
  }
  return files;
}

async function ensureTable(client: PoolClient): Promise<void> {
  await client.query(`
    create table if not exists schema_migrations (
      name text primary key,
      checksum text not null,
      applied_at timestamptz not null default now()
    )`);
}

async function readApplied(client: PoolClient): Promise<Map<string, string>> {
  const exists = await client.query<{ t: string | null }>(
    "select to_regclass('schema_migrations')::text as t",
  );
  if (!exists.rows[0]?.t) return new Map();
  const res = await client.query<{ name: string; checksum: string }>(
    "select name, checksum from schema_migrations order by name",
  );
  return new Map(res.rows.map((r) => [r.name, r.checksum]));
}

// Compares the files with what the database has run. Throws if they disagree
// in a way that a new migration can't fix (a changed or missing file).
function compare(files: MigrationFile[], applied: Map<string, string>): MigrationStatus {
  const byName = new Map(files.map((f) => [f.name, f]));
  for (const [name, checksum] of applied) {
    const file = byName.get(name);
    if (!file) {
      throw new MigrationError(
        `The database has run ${name}, but there is no such file in apps/api/migrations. ` +
          "Are you on an older branch? Switch back, or reset with: docker compose down -v",
      );
    }
    if (file.checksum !== checksum) {
      throw new MigrationError(
        `${name} changed after it ran. Never edit a migration that ran: put the change in a new file. ` +
          "(Before it's merged, you can reset your local database with: docker compose down -v)",
      );
    }
  }
  return {
    applied: files.filter((f) => applied.has(f.name)).map((f) => f.name),
    pending: files.filter((f) => !applied.has(f.name)).map((f) => f.name),
  };
}

// Read-only: what has run and what is waiting. Used by the API at startup.
export async function migrationStatus(pool: Pool, dir: string = MIGRATIONS_DIR): Promise<MigrationStatus> {
  const files = await readMigrationFiles(dir);
  const client = await pool.connect();
  try {
    return compare(files, await readApplied(client));
  } finally {
    client.release();
  }
}

// Runs every pending migration, in order. Returns the names it ran.
export async function runMigrations(
  pool: Pool,
  dir: string = MIGRATIONS_DIR,
  log: (line: string) => void = () => {},
): Promise<string[]> {
  const files = await readMigrationFiles(dir);
  const client = await pool.connect();
  try {
    // Two runners at once (two terminals, or two app containers later) would both
    // see 001 as pending. The lock makes the second one wait until the first is done.
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    await ensureTable(client);
    const { pending } = compare(files, await readApplied(client));

    const ran: string[] = [];
    for (const file of files.filter((f) => pending.includes(f.name))) {
      try {
        await client.query("BEGIN");
        // No parameters, so pg sends the whole file at once and it may hold many statements.
        await client.query(file.sql);
        await client.query("insert into schema_migrations (name, checksum) values ($1, $2)", [
          file.name,
          file.checksum,
        ]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw new MigrationError(
          `${file.name} failed and was rolled back: ${(err as Error).message}`,
          { cause: err },
        );
      }
      log(`Ran ${file.name}`);
      ran.push(file.name);
    }
    return ran;
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    client.release();
  }
}
