import { ApiError, getJobDetail } from "@/lib/engine";
import type { ExportPayload } from "@/lib/types";
import { buildCsv, filterResults } from "@/lib/filters";

export const dynamic = "force-dynamic";

/**
 * Server-side CSV export so large filtered segments download reliably and with
 * consistent escaping (including a UTF-8 BOM for Excel).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const scope = url.searchParams.get("scope") === "all" ? "all" : "filtered";
  const filters = (url.searchParams.get("filters") ?? "")
    .split(",")
    .map((filter) => filter.trim())
    .filter(Boolean);
  const query = url.searchParams.get("q") ?? "";

  try {
    const job = await getJobDetail(id);
    const rows = scope === "all" ? job.items : filterResults(job.items, job.mode, filters, query);
    const csv = buildCsv(rows, job.mode, {
      jobId: job.id,
      provider: job.provider,
      generatedAt: new Date().toISOString(),
    });

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const suffix = filters.length > 0 ? `-${filters.join("+")}` : scope === "all" ? "-all" : "-filtered";
    const filename = `mail-check-${job.mode}${suffix}-${stamp}.csv`;

    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${filename}"`,
        "cache-control": "no-store",
        "x-row-count": String(rows.length),
      },
    });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return Response.json({ error: (error as Error).message }, { status });
  }
}

/**
 * JSON variant used by the browser to build a Blob download itself. This is the
 * reliable path inside sandboxed iframes where navigation/downloads are blocked.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: { scope?: string; filters?: string[]; query?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    const job = await getJobDetail(id);
    const scope = body.scope === "all" ? "all" : "filtered";
    const filters = Array.isArray(body.filters) ? body.filters.filter((filter) => typeof filter === "string") : [];
    const query = typeof body.query === "string" ? body.query : "";
    const rows = scope === "all" ? job.items : filterResults(job.items, job.mode, filters, query);
    const csv = buildCsv(rows, job.mode, {
      jobId: job.id,
      provider: job.provider,
      generatedAt: new Date().toISOString(),
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const suffix = scope === "all" ? "all" : filters.length > 0 ? filters.join("+") : "filtered";
    const payload: ExportPayload = {
      filename: `mail-check-${job.mode}-${suffix}-${stamp}.csv`,
      csv,
      rows: rows.length,
      total: job.items.length,
      mode: job.mode,
      filters,
    };
    return Response.json(payload, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return Response.json({ error: (error as Error).message }, { status });
  }
}

/** Direct link download (used as a fallback "open in new tab"). */
export async function HEAD(request: Request, context: { params: Promise<{ id: string }> }) {
  return GET(request, context);
}

