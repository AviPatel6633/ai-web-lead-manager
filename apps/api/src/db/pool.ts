// The connection pool: the one way the API talks to PostgreSQL (D10).
import pg from "pg";

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;
// Either the pool or one client inside a transaction.
export type Db = Pool | PoolClient;

// One pool per process. It opens connections when queries need them (up to `max`)
// and reuses them, so a request doesn't pay for a new connection every time.
export function createPool(databaseUrl: string): Pool {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    // Fail fast when the database is down instead of waiting forever.
    connectionTimeoutMillis: 5_000,
  });
  // An idle connection can drop (database restarted). Without this listener the
  // error would crash the process; the pool replaces the connection by itself.
  pool.on("error", (err) => {
    console.error("PostgreSQL idle connection error:", err.message);
  });
  return pool;
}

// Turns a connection failure into a message that says what to do next.
// Only host and port are shown, never the password in the URL.
export function describeConnectionError(err: unknown, databaseUrl: string): string {
  const url = URL.parse(databaseUrl);
  const where = url ? `${url.hostname}:${url.port || "5432"}` : "the database";
  const code = (err as NodeJS.ErrnoException).code;
  if (code === "ECONNREFUSED" || code === "ENOTFOUND") {
    return `Cannot reach PostgreSQL at ${where}. Is it running? From the repo root: docker compose up -d`;
  }
  if (code === "28P01") {
    return `PostgreSQL at ${where} refused the user or password in DATABASE_URL.`;
  }
  if (code === "3D000") {
    return `The database named in DATABASE_URL does not exist at ${where}.`;
  }
  return `Database error at ${where}: ${(err as Error).message}`;
}
