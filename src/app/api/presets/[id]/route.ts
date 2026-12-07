import { eq } from "drizzle-orm";
import { db } from "@/db";
import { presets } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deleted = await db.delete(presets).where(eq(presets.id, id)).returning({ id: presets.id });
  if (deleted.length === 0) return Response.json({ error: "Preset not found." }, { status: 404 });
  return Response.json({ ok: true });
}
