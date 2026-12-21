// `npm run worker`: the background worker (4.11). Run it next to the API.
import { loadConfig, loadEnvFile } from "./config.js";
import { createPool } from "./db/pool.js";
import { runForever } from "./jobs/worker.js";

loadEnvFile();
const config = loadConfig();
const db = createPool(config.databaseUrl);
console.log(`Worker started (idle chats end after ${config.conversationIdleMinutes} min)`);
await runForever(
  { config, db, fetch },
  { idleMinutes: config.conversationIdleMinutes ?? 10, rescoreHourUtc: config.rescoreHourUtc, pollMs: 2_000 },
);
