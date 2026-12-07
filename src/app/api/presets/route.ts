import { desc } from "drizzle-orm";
import { db } from "@/db";
import { presets, type PresetRow } from "@/db/schema";
import type { Mode, PresetRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

const serialize = (row: PresetRow): PresetRecord => ({
  id: row.id,
  name: row.name,
  mode: row.mode === "api" ? "api" : "dns",
  filters: row.filters ?? [],
  createdAt: row.createdAt.toISOString(),
});

export async function GET() {
  const rows = await db.select().from(presets).orderBy(desc(presets.createdAt));
  return Response.json({ presets: rows.map(serialize) });
}

export async function POST(request: Request) {
  let body: { name?: string; mode?: string; filters?: string[] };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const name = (body.name ?? "").trim().slice(0, 60);
  const mode: Mode = body.mode === "api" ? "api" : "dns";
  const filters = Array.isArray(body.filters) ? body.filters.filter((filter) => typeof filter === "string").slice(0, 20) : [];
  if (!name) return Response.json({ error: "Give the preset a name." }, { status: 400 });
  if (filters.length === 0) return Response.json({ error: "Select at least one filter to save." }, { status: 400 });

  const [row] = await db.insert(presets).values({ name, mode, filters }).returning();
  return Response.json({ preset: serialize(row) }, { status: 201 });
}
