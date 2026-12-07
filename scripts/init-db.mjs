#!/usr/bin/env node
/**
 * Creates the app database if it does not exist, then verifies connectivity.
 *
 * Works without psql/createdb on PATH (which the Windows installer does not add),
 * because it talks to PostgreSQL through the `pg` driver that the app already uses.
 *
 * Usage:
 *   node scripts/init-db.mjs
 *   DATABASE_URL="postgresql://postgres:pw@127.0.0.1:5432/mail_checker" node scripts/init-db.mjs
 */
import { existsSync, writeFileSync } from "node:fs";
import { config as loadEnv } from "dotenv";
import pg from "pg";

loadEnv();

const green = (text) => `\u001b[32m${text}\u001b[0m`;
const red = (text) => `\u001b[31m${text}\u001b[0m`;
const yellow = (text) => `\u001b[33m${text}\u001b[0m`;
const bold = (text) => `\u001b[1m${text}\u001b[0m`;

function fail(lines) {
  console.error(`\n${red("✖ " + lines[0])}`);
  for (const line of lines.slice(1)) console.error(`  ${line}`);
  console.error();
  process.exit(1);
}

const ENV_TEMPLATE = [
  "# Mail Checker - local configuration",
  "DATABASE_URL=",
  "",
  "# Optional: free Telegram delivery (https://t.me/BotFather)",
  "TELEGRAM_BOT_TOKEN=",
  "TELEGRAM_CHAT_ID=",
  "",
  "# Optional: password-protect the app when hosting it publicly",
  "APP_PASSWORD=",
  "",
].join("\n");

if (!existsSync(".env") && !process.env.DATABASE_URL) {
  // Self-sufficient: never require the optional .env.example dotfile.
  writeFileSync(".env", ENV_TEMPLATE, "utf8");
  fail([
    "Created .env for you, but DATABASE_URL is still empty.",
    "Open .env and set your PostgreSQL connection string, then run this command again:",
    "  postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/mail_checker",
    "",
    "Windows tip: run .\\setup-windows.cmd and it will fill this in for you.",
  ]);
}

const rawUrl = process.env.DATABASE_URL?.trim();
if (!rawUrl) {
  fail([
    "DATABASE_URL is empty in .env.",
    "Set it to your PostgreSQL connection string, for example:",
    "  postgresql://postgres:YOUR_PASSWORD@127.0.0.1:5432/mail_checker",
  ]);
}

if (/YOUR_PASSWORD|CHANGE_ME|your-password/i.test(rawUrl)) {
  fail([
    "DATABASE_URL still contains a placeholder password.",
    "Replace YOUR_PASSWORD with the postgres password you chose during installation.",
  ]);
}

let target;
try {
  target = new URL(rawUrl);
} catch {
  fail([
    "DATABASE_URL is not a valid URL.",
    "Correct shape: postgresql://USER:PASSWORD@HOST:PORT/DATABASE",
  ]);
}

const database = decodeURIComponent(target.pathname.replace(/^\//, "")) || "postgres";
const admin = new URL(rawUrl);
admin.pathname = "/postgres";

const describeTarget = `${target.hostname}:${target.port || "5432"}/${database}`;

const ssl = /sslmode=(require|verify-ca|verify-full)/.test(rawUrl) ? { rejectUnauthorized: false } : undefined;

const clientOptions = (url) => ({
  connectionString: url.toString(),
  ssl,
  connectionTimeoutMillis: 8000,
});

async function connect(url) {
  const client = new pg.Client(clientOptions(url));
  await client.connect();
  return client;
}

function guidance(error) {
  const message = String(error?.message ?? error);
  const code = error?.code ?? "";

  if (code === "ECONNREFUSED") {
    return [
      "PostgreSQL is not accepting connections on " + describeTarget + ".",
      "",
      "Windows: open PowerShell as Administrator and start the service, e.g.",
      '  Get-Service postgresql*            # find the name',
      '  Start-Service postgresql-x64-18    # start it (replace 18 with your version)',
      "macOS:   brew services start postgresql@16",
      "Ubuntu:  sudo systemctl start postgresql",
      "",
      "If you have not installed PostgreSQL yet, either install it or use a free cloud database:",
      "  https://neon.tech  → copy the connection string into DATABASE_URL (add ?sslmode=require)",
    ];
  }
  if (code === "28P01" || /password authentication failed/i.test(message)) {
    return [
      "PostgreSQL rejected the password for user '" + (decodeURIComponent(target.username) || "postgres") + "'.",
      "",
      "Use the password you typed when installing PostgreSQL. Special characters must be URL-encoded:",
      "  @ → %40    : → %3A    / → %2F    # → %23    ? → %3F",
      "",
      "Forgot it? Reset it on Windows:",
      '  1. Open C:\\Program Files\\PostgreSQL\\18\\data\\pg_hba.conf as Administrator',
      '  2. Change the "host ... scram-sha-256" lines to "trust", save',
      '  3. Restart the service:  Restart-Service postgresql-x64-18',
      `  4. Run:  & "C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe" -U postgres -c "ALTER USER postgres PASSWORD 'newpassword';"`,
      "  5. Put the original pg_hba.conf lines back and restart the service.",
      "  6. Update DATABASE_URL with the new password.",
    ];
  }
  if (code === "3D000" || /database .* does not exist/i.test(message)) {
    return ["The database does not exist and could not be created automatically.", message];
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return [
      `Host "${target.hostname}" could not be resolved.`,
      "Check the hostname in DATABASE_URL (local installs use 127.0.0.1).",
    ];
  }
  if (code === "SELF_SIGNED_CERT_IN_CHAIN" || /self.signed certificate/i.test(message)) {
    return ["The server uses a self-signed certificate.", "Append ?sslmode=require to DATABASE_URL."];
  }
  return [
    "Could not connect to PostgreSQL with DATABASE_URL =",
    "  " + rawUrl.replace(/:\/\/([^:]+):[^@]*@/, "://$1:****@"),
    "",
    "Details: " + message,
  ];
}

const quoteIdent = (name) => `"${name.replace(/"/g, '""')}"`;

let adminClient;
try {
  adminClient = await connect(admin);
} catch (error) {
  if (error?.code === "28P01") {
    // Password is wrong before we ever reach the target database.
    fail(guidance(error));
  }
  if (error?.code === "3D000") {
    fail([
      "Connected to the server, but the maintenance database 'postgres' is missing.",
      "Point DATABASE_URL at an existing database (for example: /postgres).",
    ]);
  }
  fail(guidance(error));
}

console.log(green("✔ Connected to PostgreSQL at " + describeTarget));

try {
  const existing = await adminClient.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
  if (existing.rowCount > 0) {
    console.log(yellow("• Database \"" + database + "\" already exists — nothing to create."));
  } else {
    try {
      await adminClient.query(`CREATE DATABASE ${quoteIdent(database)}`);
      console.log(green("✔ Created database \"" + database + "\""));
    } catch (error) {
      if (error?.code === "42501") {
        console.log(
          yellow(
            '• The user lacks permission to create databases. Ask an admin to run: CREATE DATABASE "' +
              database +
              '" OWNER ' +
              quoteIdent(decodeURIComponent(target.username) || "postgres") +
              ";",
          ),
        );
      } else if (error?.code === "42P04") {
        console.log(yellow('• Database "' + database + '" already exists.'));
      } else {
        throw error;
      }
    }
  }
} finally {
  await adminClient.end().catch(() => {});
}

let appClient;
try {
  appClient = await connect(target);
  const version = await appClient.query("SELECT current_database() AS db, current_user AS usr");
  const row = version.rows[0];
  console.log(green(`✔ Ready: database "${row.db}" as user "${row.usr}"`));
  console.log(bold("\nNext: npx drizzle-kit push   (creates the tables), then npm run dev"));
} catch (error) {
  fail(guidance(error));
} finally {
  if (appClient) await appClient.end().catch(() => {});
}
