import { eq } from "drizzle-orm";
import { db } from "@/db";
import { deliveries, integrations } from "@/db/schema";
import { ApiError, getJobDetail } from "@/lib/engine";
import { buildCsv, filterResults } from "@/lib/filters";
import { resolveTelegram, sendTelegramDocument } from "@/lib/telegram";
import type { DeliveryRecord } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Free delivery channel: sends the filtered/all export to Telegram as a CSV (or
 * a plain address list) document. No email provider or paid API required.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: {
    channel?: string;
    scope?: string;
    filters?: string[];
    query?: string;
    format?: "csv" | "emails";
    chatId?: string;
    caption?: string;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const [saved] = await db.select().from(integrations).where(eq(integrations.kind, "telegram")).limit(1);
  const credentials = resolveTelegram(saved);
  if (!credentials) {
    return Response.json(
      {
        error: "Telegram is not connected yet.",
        detail: "Save your bot token in the delivery panel — Telegram delivery is free and needs no email provider.",
      },
      { status: 400 },
    );
  }

  const chatId = (body.chatId ?? credentials.chatId ?? "").trim();
  if (!chatId) {
    return Response.json({ error: "Add a Telegram chat id first.", detail: "Use “Find chat IDs” in the delivery panel." }, { status: 400 });
  }

  try {
    const job = await getJobDetail(id);
    const scope = body.scope === "all" ? "all" : "filtered";
    const filters = Array.isArray(body.filters) ? body.filters.filter((filter) => typeof filter === "string") : [];
    const query = typeof body.query === "string" ? body.query : "";
    const rows = scope === "all" ? job.items : filterResults(job.items, job.mode, filters, query);
    if (rows.length === 0) {
      return Response.json({ error: "No rows match the current filters, so nothing was sent." }, { status: 400 });
    }

    const format = body.format === "emails" ? "emails" : "csv";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const suffix = scope === "all" ? "all" : filters.length > 0 ? filters.join("+") : "filtered";
    const filename =
      format === "emails"
        ? `mail-list-${job.mode}-${suffix}-${stamp}.txt`
        : `mail-check-${job.mode}-${suffix}-${stamp}.csv`;

    const content =
      format === "emails"
        ? rows.map((row) => row.email).join("\n") + "\n"
        : buildCsv(rows, job.mode, { jobId: job.id, provider: job.provider, generatedAt: new Date().toISOString() });

    const caption = (
      body.caption ??
      [
        `📬 ${job.label}`,
        `${rows.length} of ${job.items.length} addresses · ${job.mode === "api" ? job.provider ?? "provider" : "DNS scan"}`,
        filters.length > 0 ? `Filters: ${filters.join(", ")}` : "No filters (full selection)",
      ].join("\n")
    ).slice(0, 900);

    const sent = await sendTelegramDocument({
      token: credentials.token,
      chatId,
      filename,
      content,
      caption,
    });

    const [delivery] = await db
      .insert(deliveries)
      .values({
        jobId: job.id,
        jobLabel: job.label,
        channel: "telegram",
        target: chatId,
        format,
        scope,
        rowCount: rows.length,
        status: sent.ok ? "sent" : "failed",
        detail: sent.ok ? sent.message : `${sent.message}${sent.detail ? ` — ${sent.detail}` : ""}`,
      })
      .returning();

    const record: DeliveryRecord = {
      id: delivery.id,
      jobId: delivery.jobId,
      jobLabel: delivery.jobLabel,
      channel: delivery.channel,
      target: delivery.target,
      format: delivery.format,
      scope: delivery.scope,
      rowCount: delivery.rowCount,
      status: delivery.status === "failed" ? "failed" : "sent",
      detail: delivery.detail,
      createdAt: delivery.createdAt.toISOString(),
    };

    if (!sent.ok) {
      return Response.json({ error: sent.message, detail: sent.detail, delivery: record }, { status: 502 });
    }
    return Response.json({ delivery: record, message: sent.message, rows: rows.length, filename });
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return Response.json({ error: (error as Error).message }, { status });
  }
}
