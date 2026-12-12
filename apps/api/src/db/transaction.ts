// Run several queries as one unit: all of them are saved, or none (#56).
// Step 2.4 uses it to save a reply and its LLM call together.
import type { Pool, PoolClient } from "./pool.js";

export async function withTransaction<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  // A transaction lives on one connection, so every query in `work` must use
  // this client, not the pool (the pool could hand out a different connection).
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
      broken = true; // the connection itself failed
    });
    throw err;
  } finally {
    // release(true) closes a broken connection instead of returning it to the pool.
    client.release(broken);
  }
}
