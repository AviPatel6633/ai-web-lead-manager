// `npm run seed:sample`: loads six sample chats into an EMPTY dev database
// (after `npm run migrate`), so the reports and the dashboard have data.
import { readFile } from "node:fs/promises";
import { loadEnvFile, readDatabaseUrl } from "./config.js";
import { createPool } from "./db/pool.js";

loadEnvFile();
const pool = createPool(readDatabaseUrl());
try {
  const { rows } = await pool.query<{ n: string }>("select count(*) as n from conversations");
  if (rows[0].n !== "0") {
    console.error("The database already has conversations; the sample is only for an empty one.");
    process.exitCode = 1;
  } else {
    const sql = await readFile(new URL("../tests/fixtures/sample-chats.sql", import.meta.url), "utf8");
    await pool.query(sql);
    console.log("Loaded 6 sample chats.");
  }
} finally {
  await pool.end();
}
