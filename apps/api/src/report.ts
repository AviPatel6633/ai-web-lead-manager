// `npm run report`: prints the usage reports (step 2.9) for the database in DATABASE_URL.
import { loadEnvFile, readDatabaseUrl } from "./config.js";
import { createPool } from "./db/pool.js";
import * as q from "./reports/queries.js";

loadEnvFile();
const pool = createPool(readDatabaseUrl());
try {
  console.log("Cost per conversation"); console.table(await q.costPerConversation(pool));
  console.log("Cost per task"); console.table(await q.costPerTask(pool));
  console.log("Average turns"); console.table([await q.averageTurns(pool)]);
  console.log("Longest chats"); console.table(await q.longestChats(pool));
  console.log("Visitors still waiting"); console.table(await q.visitorsWaiting(pool));
  console.log("Cost per day (UTC)"); console.table(await q.costPerDay(pool));
} finally {
  await pool.end();
}
