import { config as loadEnv } from "dotenv";
import { defineConfig } from "drizzle-kit";

loadEnv();

const url = process.env.DATABASE_URL?.trim();

if (!url) {
  console.warn(
    [
      "",
      "! DATABASE_URL is not set (no .env or empty value).",
      "  Falling back to postgresql://postgres:postgres@127.0.0.1:5432/mail_checker",
      "  Run `node scripts/init-db.mjs` or the setup script to create .env properly.",
      "",
    ].join("\n"),
  );
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: url || "postgresql://postgres:postgres@127.0.0.1:5432/mail_checker",
  },
  verbose: true,
  strict: false,
});
