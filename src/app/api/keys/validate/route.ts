import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { providerKeys, type ProviderKeyRow } from "@/db/schema";
import { isProviderId } from "@/lib/provider-meta";
import { validateProviderKey } from "@/lib/providers";
import type { KeyRecord, ProviderConfig } from "@/lib/types";

export const dynamic = "force-dynamic";

const serialize = (row: ProviderKeyRow): KeyRecord => ({
  id: row.id,
  provider: row.provider,
  label: row.label,
  masked: row.masked,
  status: row.status as KeyRecord["status"],
  statusMessage: row.statusMessage,
  lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
});

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(Math.max(limit, 1), Math.max(items.length, 1)) }, async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        out[index] = await worker(items[index]);
      }
    }),
  );
  return out;
}

export async function POST(request: Request) {
  let body: { ids?: string[]; provider?: string; config?: ProviderConfig; secret?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  // Validate a raw, not-yet-saved key (used by the diagnostics panel).
  if (body.secret) {
    const provider = (body.provider ?? "").trim();
    if (!isProviderId(provider)) return Response.json({ error: "Unknown provider." }, { status: 400 });
    const outcome = await validateProviderKey(provider, body.secret.trim(), body.config ?? {});
    return Response.json({ outcome });
  }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === "string") : [];
  if (ids.length === 0) return Response.json({ error: "Select at least one saved key." }, { status: 400 });

  const rows = await db.select().from(providerKeys).where(inArray(providerKeys.id, ids));
  const config = body.config ?? {};

  const updated = await mapLimit(rows, 3, async (row) => {
    const outcome = await validateProviderKey(row.provider, row.secret, config);
    const [next] = await db
      .update(providerKeys)
      .set({ status: outcome.status, statusMessage: outcome.message, lastCheckedAt: new Date() })
      .where(eq(providerKeys.id, row.id))
      .returning();
    return serialize(next);
  });

  return Response.json({ keys: updated });
}
