import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { providerKeys, type ProviderKeyRow } from "@/db/schema";
import { providerMeta, isProviderId } from "@/lib/provider-meta";
import { maskKey, validateProviderKey } from "@/lib/providers";
import type { KeyRecord, ProviderConfig } from "@/lib/types";

export const dynamic = "force-dynamic";

function serialize(row: ProviderKeyRow): KeyRecord {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    masked: row.masked,
    status: row.status as KeyRecord["status"],
    statusMessage: row.statusMessage,
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function GET() {
  const rows = await db.select().from(providerKeys).orderBy(desc(providerKeys.createdAt));
  return Response.json({ keys: rows.map(serialize) });
}

export async function POST(request: Request) {
  let body: { provider?: string; label?: string; secret?: string; config?: ProviderConfig };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const provider = (body.provider ?? "").trim();
  const secret = (body.secret ?? "").trim();
  if (!isProviderId(provider)) {
    return Response.json({ error: "Choose a valid provider." }, { status: 400 });
  }
  if (secret.length < 4) {
    return Response.json({ error: "API key looks too short." }, { status: 400 });
  }

  const meta = providerMeta(provider);
  const label = (body.label ?? "").trim() || `${meta.name} key`;

  const [inserted] = await db
    .insert(providerKeys)
    .values({
      provider,
      label,
      masked: maskKey(secret),
      secret,
      status: "unchecked",
    })
    .returning();

  const outcome = await validateProviderKey(provider, secret, body.config ?? {});
  const [updated] = await db
    .update(providerKeys)
    .set({
      status: outcome.status,
      statusMessage: outcome.message,
      lastCheckedAt: new Date(),
    })
    .where(eq(providerKeys.id, inserted.id))
    .returning();

  return Response.json({ key: serialize(updated), message: outcome.message }, { status: 201 });
}
