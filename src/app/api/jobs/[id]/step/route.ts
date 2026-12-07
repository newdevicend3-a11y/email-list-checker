import { ApiError, runJobStep } from "@/lib/engine";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const step = await runJobStep(id);
    return Response.json(step);
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return Response.json({ error: (error as Error).message }, { status });
  }
}
