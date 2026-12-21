// `npm run create-admin -- you@example.com "Your Name"`: makes (or promotes) the
// super-admin who runs the product (7.8), and makes them an owner of the
// Default organization so the dashboard has something to show.
// The password comes from SUPER_ADMIN_PASSWORD, or is asked for here.
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { hashPassword, passwordProblem } from "./auth/password.js";
import { loadConfig, loadEnvFile } from "./config.js";
import { createPool } from "./db/pool.js";
import { DEFAULT_ORG_ID } from "./orgs/constants.js";
import { cleanEmail } from "./orgs/invites.js";

loadEnvFile();
const config = loadConfig();
const email = cleanEmail(process.argv[2]);
const name = (process.argv[3] ?? "").trim();
if (!email) {
  console.error('Usage: npm run create-admin -- you@example.com "Your Name"');
  process.exit(1);
}

let password = process.env.SUPER_ADMIN_PASSWORD ?? "";
if (!password) {
  const rl = createInterface({ input: stdin, output: stdout });
  password = await rl.question("Password (at least 10 characters): ");
  rl.close();
}
const problem = passwordProblem(password, email);
if (problem) {
  console.error(problem);
  process.exit(1);
}

const db = createPool(config.databaseUrl);
try {
  const user = await db.query<{ id: string }>(
    `insert into users (email, name, password_hash, is_super_admin) values ($1, $2, $3, true)
     on conflict (lower(email)) do update set is_super_admin = true, password_hash = excluded.password_hash,
       name = coalesce(nullif(excluded.name, ''), users.name)
     returning id`,
    [email, name, await hashPassword(password)],
  );
  await db.query(
    `insert into memberships (org_id, user_id, role) values ($1, $2, 'owner') on conflict do nothing`,
    [DEFAULT_ORG_ID, user.rows[0]!.id],
  );
  console.log(`Super-admin ready: ${email}. Sign in at ${config.appUrl}/login`);
} finally {
  await db.end();
}
