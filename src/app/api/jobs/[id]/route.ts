import { eq } from "drizzle-orm";
import { db } from "@/db";
import { jobs } from "@/db/schema";
import { ApiError, getJobDetail } from "@/lib/engine";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const detail = await getJobDetail(id);
    return Response.json({ job: detail });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return Response.json({ error: (error as Error).message }, { status });
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deleted = await db.delete(jobs).where(eq(jobs.id, id)).returning({ id: jobs.id });
  if (deleted.length === 0) return Response.json({ error: "Run not found." }, { status: 404 });
  return Response.json({ ok: true });
}
