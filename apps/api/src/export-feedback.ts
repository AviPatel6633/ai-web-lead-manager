// `npm run export-feedback -- [--org <id>] [--redact] [--out <file>]`
// Writes eval cases from leads the team marked good or bad (8.6). The default
// file is services/ai/evals/golden/feedback.jsonl, which git ignores because it
// holds real visitor messages. Run the eval on it with:
//   cd services/ai && python -m evals.run_extraction --cases evals/golden/feedback.jsonl
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadConfig, loadEnvFile } from "./config.js";
import { createPool } from "./db/pool.js";
import { feedbackCases } from "./feedback/export.js";

loadEnvFile();
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const out = flag("--out") ?? fileURLToPath(new URL("../../../services/ai/evals/golden/feedback.jsonl", import.meta.url));
const db = createPool(loadConfig().databaseUrl);
try {
  const cases = await feedbackCases(db, flag("--org") ?? null, { redact: args.includes("--redact") });
  await writeFile(out, cases.map((c) => JSON.stringify(c)).join("\n") + (cases.length ? "\n" : ""));
  console.log(`${cases.length} cases written to ${out}`);
} finally {
  await db.end();
}
