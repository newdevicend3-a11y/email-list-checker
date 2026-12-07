import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { deliveries, integrations } from "@/db/schema";
import { telegramSettings } from "@/lib/telegram-settings";
import type { DeliveryRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  const [row] = await db.select().from(integrations).where(eq(integrations.kind, "telegram")).limit(1);
  const recent = await db.select().from(deliveries).orderBy(desc(deliveries.createdAt)).limit(10);
  return Response.json({
    telegram: telegramSettings(row),
    deliveries: recent.map(
      (entry): DeliveryRecord => ({
        id: entry.id,
        jobId: entry.jobId,
        jobLabel: entry.jobLabel,
        channel: entry.channel,
        target: entry.target,
        format: entry.format,
        scope: entry.scope,
        rowCount: entry.rowCount,
        status: entry.status === "failed" ? "failed" : "sent",
        detail: entry.detail,
        createdAt: entry.createdAt.toISOString(),
      }),
    ),
  });
}
