// Tenant isolation (7.3). Every dashboard query runs inside withTenant: one
// transaction that switches to the role lm_tenant and sets app.org_id, so the
// row-level security policies of migration 006 hide every other organization's
// rows, even from a query that forgot its WHERE clause.
import type { Pool, PoolClient } from "./pool.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withTenant<T>(db: Pool, orgId: string, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!UUID.test(orgId)) throw new Error("withTenant needs an organization id");
  const client = await db.connect();
  let broken = false;
  try {
    await client.query("begin");
    // Both are LOCAL: they end with the transaction, so a pooled connection
    // never carries one tenant's setting into the next request.
    await client.query("set local role lm_tenant");
    await client.query("select set_config('app.org_id', $1, true)", [orgId]);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}
