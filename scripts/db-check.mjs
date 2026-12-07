#!/usr/bin/env node
/**
 * Verifies DATABASE_URL: connection, tables, row counts.
 *
 * Usage (PowerShell):
 *   npx drizzle-kit push --force
 *   npm run db:check
 *
 * Reads DATABASE_URL from the environment first, then from .env.
 */
import { config as loadEnv } from "dotenv";
import pg from "pg";

loadEnv();

const url = process.env.DATABASE_URL?.trim();
const green = (t) => `\u001b[32m${t}\u001b[0m`;
const red = (t) => `\u001b[31m${t}\u001b[0m`;
const yellow = (t) => `\u001b[33m${t}\u001b[0m`;

if (!url) {
  console.error(red("DATABASE_URL is not set."));
  console.error("PowerShell:  $env:DATABASE_URL=\"postgresql://...\"; npm run db:check");
  console.error("or put it in .env and re-run.");
  process.exit(1);
}

const EXPECTED = ["jobs", "job_items", "provider_keys", "presets", "integrations", "deliveries"];

let target = "unparseable URL";
try {
  const parsed = new URL(url);
  target = `${parsed.hostname}:${parsed.port || "5432"}${parsed.pathname}`;
} catch {
  /* keep placeholder */
}

const ssl = /sslmode=(require|verify-ca|verify-full)/.test(url) ? { rejectUnauthorized: false } : undefined;
const client = new pg.Client({ connectionString: url, ssl, connectionTimeoutMillis: 10_000 });

try {
  await client.connect();
  console.log(green(`✔ Connected to ${target}`));
} catch (error) {
  console.error(red(`✖ Could not connect to ${target}`));
  console.error(`  ${error.message}`);
  if (/password authentication failed/i.test(error.message)) {
    console.error("  → URL-encode special characters in the password (@ → %40, # → %23, : → %3A).");
  }
  if (/ENOTFOUND|EAI_AGAIN/i.test(error.message)) {
    console.error("  → Check the host (Neon hosts end with -pooler for the pooled endpoint).");
  }
  if (/self.signed|certificate/i.test(error.message)) {
    console.error("  → Append ?sslmode=require to DATABASE_URL.");
  }
  process.exit(1);
}

const view = await client.query(
  "select tablename from pg_tables where schemaname = 'public' order by tablename",
);
const present = view.rows.map((row) => row.tablename);
const missing = EXPECTED.filter((table) => !present.includes(table));

console.log(`\nTables found (${present.length}): ${present.join(", ") || "none"}`);

if (missing.length > 0) {
  console.log(yellow(`\n! Missing: ${missing.join(", ")}`));
  console.log("  Create them with:  npx drizzle-kit push --force");
} else {
  console.log(green("✔ All application tables exist"));
  for (const table of EXPECTED) {
    const { rows } = await client.query(`select count(*)::int as count from "${table}"`);
    console.log(`  ${table.padEnd(15)} ${rows[0].count} row(s)`);
  }
}

await client.end();
process.exit(missing.length === 0 ? 0 : 2);
