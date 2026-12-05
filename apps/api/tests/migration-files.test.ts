// The file rules of the migration runner. No database needed.
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, readMigrationFiles } from "../src/db/migrations.js";
import { migrationsDir } from "./db/helpers.js";

describe("readMigrationFiles", () => {
  it("reads the repo's migrations in order, starting with 001", async () => {
    const files = await readMigrationFiles(MIGRATIONS_DIR);
    expect(files[0]?.name).toBe("001_create_chat_tables.sql");
    expect(files.map((f) => f.name)).toEqual(files.map((f) => f.name).toSorted());
  });

  it("sorts by name and ignores files that aren't .sql", async () => {
    const dir = await migrationsDir({
      "002_b.sql": "select 2;",
      "001_a.sql": "select 1;",
      "README.md": "notes",
    });
    expect((await readMigrationFiles(dir)).map((f) => f.name)).toEqual(["001_a.sql", "002_b.sql"]);
  });

  it("gives the same checksum for CRLF and LF line endings", async () => {
    const lf = await readMigrationFiles(await migrationsDir({ "001_a.sql": "select 1;\nselect 2;\n" }));
    const crlf = await readMigrationFiles(await migrationsDir({ "001_a.sql": "select 1;\r\nselect 2;\r\n" }));
    expect(crlf[0]?.checksum).toBe(lf[0]?.checksum);
  });

  it.each(["1_a.sql", "001-a.sql", "001_Create.sql", "001.sql"])("refuses the badly named %s", async (name) => {
    const dir = await migrationsDir({ [name]: "select 1;" });
    await expect(readMigrationFiles(dir)).rejects.toThrow("migration names look like 001_create_chat_tables.sql");
  });

  it("refuses two files with the same number", async () => {
    const dir = await migrationsDir({ "001_a.sql": "select 1;", "001_b.sql": "select 1;" });
    await expect(readMigrationFiles(dir)).rejects.toThrow("001_a.sql and 001_b.sql have the same number 001");
  });

  it.each(["BEGIN;", "commit;", "  ROLLBACK ;", "start transaction;"])("refuses a file containing %s", async (stmt) => {
    const dir = await migrationsDir({ "001_a.sql": `create table t (x int);\n${stmt}\n` });
    await expect(readMigrationFiles(dir)).rejects.toThrow("contains BEGIN, COMMIT or ROLLBACK");
  });

  it("allows the words in comments and PL/pgSQL bodies", async () => {
    const sql = [
      "-- No BEGIN or COMMIT in this file.",
      "create function f() returns int language plpgsql as $$",
      "BEGIN",
      "  return 1;",
      "END;",
      "$$;",
    ].join("\n");
    const dir = await migrationsDir({ "001_a.sql": sql });
    await expect(readMigrationFiles(dir)).resolves.toHaveLength(1);
  });
});
