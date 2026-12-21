import { createApp } from "./app.js";
import { installRedactingConsole } from "./security/redact.js";
import { initTracing } from "./telemetry/tracing.js";
import { createClient } from "redis";
import { RedisQueue } from "./jobs/jobQueue.js";
import { RedisLimiter } from "./security/rateLimit.js";
import { loadConfig, loadEnvFile } from "./config.js";
import { MigrationError, migrationStatus } from "./db/migrations.js";
import { createPool, describeConnectionError } from "./db/pool.js";

installRedactingConsole();
loadEnvFile();
initTracing("lead-manager-api");
const config = loadConfig();
const pool = createPool(config.databaseUrl);

// D11: the API checks that every migration has run, and stops with a clear message
// if not. It never migrates by itself: you run `npm run migrate` when you choose to.
try {
  const { pending } = await migrationStatus(pool);
  if (pending.length > 0) {
    console.error(
      `The database is missing ${pending.length} migration(s): ${pending.join(", ")}.\n` +
        "Run `npm run migrate` in apps/api, then start the API again.",
    );
    process.exit(1);
  }
} catch (err) {
  console.error(err instanceof MigrationError ? err.message : describeConnectionError(err, config.databaseUrl));
  process.exit(1);
}

const queue = config.redisUrl ? await RedisQueue.connect(config.redisUrl) : undefined;
let limiter;
if (config.redisUrl) {
  const redis = createClient({ url: config.redisUrl });
  redis.on("error", (err) => console.error("Redis error:", err));
  await redis.connect();
  limiter = new RedisLimiter(redis);
}
const app = createApp({ config, db: pool, queue, limiter });

app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port} (AI service: ${config.aiServiceUrl}, database ready)`);
});
