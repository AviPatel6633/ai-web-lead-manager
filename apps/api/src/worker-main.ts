// `npm run worker`: the background worker (4.11). Run it next to the API.
import { loadConfig, loadEnvFile } from "./config.js";
import { installRedactingConsole } from "./security/redact.js";
import { initTracing } from "./telemetry/tracing.js";
import { createPool } from "./db/pool.js";
import { RedisQueue } from "./jobs/jobQueue.js";
import { runForever } from "./jobs/worker.js";

installRedactingConsole();
loadEnvFile();
initTracing("lead-manager-worker");
const config = loadConfig();
const db = createPool(config.databaseUrl);
console.log(`Worker started (idle chats end after ${config.conversationIdleMinutes} min)`);
const queue = config.redisUrl ? await RedisQueue.connect(config.redisUrl) : undefined;
console.log(`Job queue: ${queue ? "Redis" : "PostgreSQL"}`);
await runForever(
  { config, db, fetch, queue },
  { idleMinutes: config.conversationIdleMinutes ?? 10, rescoreHourUtc: config.rescoreHourUtc, pollMs: 2_000 },
);
