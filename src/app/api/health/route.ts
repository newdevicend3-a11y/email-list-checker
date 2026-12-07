import { sql } from "drizzle-orm";
import { databaseTarget, db, dbConfigured } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();

  if (!dbConfigured) {
    return Response.json(
      {
        ok: false,
        database: databaseTarget(),
        error: "DATABASE_URL is not set for this deployment.",
        fix: [
          "Vercel → Project → Settings → Environment Variables → add DATABASE_URL (Neon pooled URL with ?sslmode=require) for Production/Preview/Development.",
          "Then Deployments → ⋯ → Redeploy (env changes only apply to new deployments).",
          "Create the tables once from your machine: DATABASE_URL=\"…\" npx drizzle-kit push",
        ],
      },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    await db.execute(sql`select 1`);
    return Response.json(
      {
        ok: true,
        database: databaseTarget(),
        latencyMs: Date.now() - started,
        runtime: process.env.VERCEL ? "vercel" : "node",
        checkedAt: new Date().toISOString(),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      {
        ok: false,
        database: databaseTarget(),
        error: (error as Error).message,
        hint: "Check DATABASE_URL (pooled host, ?sslmode=require) and that tables exist: npx drizzle-kit push",
      },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}
