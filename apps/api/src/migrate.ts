// `npm run migrate`: runs every migration that hasn't run yet (D11).
// The API never does this by itself; it only checks at startup (src/server.ts).
import { loadEnvFile, readDatabaseUrl } from "./config.js";
import { MigrationError, runMigrations } from "./db/migrations.js";
import { createPool, describeConnectionError } from "./db/pool.js";

loadEnvFile();
const databaseUrl = readDatabaseUrl();
const pool = createPool(databaseUrl);

try {
  const ran = await runMigrations(pool, undefined, (line) => console.log(line));
  console.log(ran.length === 0 ? "Nothing to run: the database is up to date." : `Done: ${ran.length} migration(s).`);
} catch (err) {
  console.error(err instanceof MigrationError ? err.message : describeConnectionError(err, databaseUrl));
  process.exitCode = 1;
} finally {
  await pool.end();
}
