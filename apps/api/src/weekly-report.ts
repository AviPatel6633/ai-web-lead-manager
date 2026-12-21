// `npm run weekly-report -- <business slug> [days]` (12.6): the weekly report on
// lead quality and AI cost for one business, as Markdown, from DATABASE_URL.
//   npm run weekly-report -- bloom-dental > report.md
import { loadEnvFile, readDatabaseUrl } from "./config.js";
import { createPool } from "./db/pool.js";
import { withTenant } from "./db/tenant.js";
import { weeklyMarkdown, weeklyNumbers } from "./reports/weekly.js";

loadEnvFile();
const slug = process.argv[2];
const days = Number(process.argv[3] ?? 7);
if (!slug || !Number.isInteger(days) || days < 1 || days > 90) {
  console.error("Usage: npm run weekly-report -- <business slug> [days, 1 to 90]");
  process.exit(1);
}
const pool = createPool(readDatabaseUrl());
try {
  const org = (await pool.query<{ id: string; name: string }>("select id, name from organizations where slug = $1", [slug])).rows[0];
  if (!org) {
    console.error(`No business with the slug "${slug}"`);
    process.exit(1);
  }
  const numbers = await withTenant(pool, org.id, (client) => weeklyNumbers(client, days));
  console.log(weeklyMarkdown(org.name, numbers));
} finally {
  await pool.end();
}
