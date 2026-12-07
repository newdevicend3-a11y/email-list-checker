import { eq } from "drizzle-orm";
import { db } from "@/db";
import { providerKeys } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deleted = await db.delete(providerKeys).where(eq(providerKeys.id, id)).returning({ id: providerKeys.id });
  if (deleted.length === 0) return Response.json({ error: "Key not found." }, { status: 404 });
  return Response.json({ ok: true });
}
