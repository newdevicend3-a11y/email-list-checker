import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const configuredUrl = process.env.DATABASE_URL?.trim();
const connectionString: string = configuredUrl ?? "";

/**
 * IMPORTANT: this module must never throw at import time.
 *
 * Next.js imports route/page modules during `next build`, so a top-level throw
 * would fail the Vercel build whenever DATABASE_URL is not set yet (for example
 * the very first deployment, before environment variables are added). Instead
 * we bind a placeholder DSN and let queries fail at request time with a clear
 * message; `/api/health` reports it and the rest of the app keeps building.
 */
export const dbConfigured = Boolean(connectionString);

const FALLBACK_DSN = "postgresql://missing:missing@127.0.0.1:1/missing?connect_timeout=1";

const globalForDb = globalThis as typeof globalThis & {
  __mailCheckerPool?: Pool;
};

function createPool(): Pool {
  const dsn = dbConfigured ? connectionString : FALLBACK_DSN;
  const isServerless = Boolean(process.env.VERCEL);
  const requestedMax = Number(process.env.DATABASE_POOL_MAX ?? (isServerless ? 3 : 10));
  const max = Number.isFinite(requestedMax) ? Math.min(Math.max(Math.trunc(requestedMax), 1), 20) : 3;

  const pool = new Pool({
    connectionString: dsn,
    max,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: dp_connectionTimeout(),
    ssl: /sslmode=(require|verify-ca|verify-full)/.test(dsn) ? { rejectUnauthorized: false } : undefined,
  });

  // Never let an idle-client error crash the lambda/runtime.
  pool.on("error", (error) => {
    console.error("[db] idle client error:", error.message);
  });

  return pool;
}

function dp_connectionTimeout(): number {
  return dbConfigured ? 10_000 : 2_000;
}

export const pool = globalForDb.__mailCheckerPool ?? createPool();
globalForDb.__mailCheckerPool = pool;

export const db = drizzle(pool);

/** Diagnostics for /api/health — prints where the app believes it is connected. */
export function databaseTarget(): string {
  if (!dbConfigured) return "DATABASE_URL is not set";
  try {
    const url = new URL(connectionString);
    return `${url.hostname}:${url.port || "5432"}${url.pathname}`;
  } catch {
    return "unparseable DATABASE_URL";
  }
}
