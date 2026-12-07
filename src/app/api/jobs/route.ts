import { desc, inArray } from "drizzle-orm";
import { db } from "@/db";
import { jobs, providerKeys } from "@/db/schema";
import { MAX_EMAILS, toSummary } from "@/lib/engine";
import { parseEmails, validateSyntax } from "@/lib/email";
import { isProviderId, providerMeta } from "@/lib/provider-meta";
import type { KeyHealthEntry, Mode, ProviderConfig } from "@/lib/types";
import { normalizeSmtpConfig } from "@/lib/smtp";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const limitParam = Number(new URL(request.url).searchParams.get("limit") ?? "8");
  const limit = Number.isFinite(limitParam) ? Math.min(Math.max(Math.trunc(limitParam), 1), 50) : 8;
  const rows = await db
    .select({
      id: jobs.id,
      label: jobs.label,
      mode: jobs.mode,
      provider: jobs.provider,
      providerConfig: jobs.providerConfig,
      keyIds: jobs.keyIds,
      keyHealth: jobs.keyHealth,
      emails: jobs.emails,
      dnsCache: jobs.dnsCache,
      counts: jobs.counts,
      total: jobs.total,
      processed: jobs.processed,
      status: jobs.status,
      error: jobs.error,
      createdAt: jobs.createdAt,
      updatedAt: jobs.updatedAt,
    })
    .from(jobs)
    .orderBy(desc(jobs.createdAt))
    .limit(limit);

  return Response.json({ jobs: rows.map((row) => toSummary({ ...row, providerConfig: row.providerConfig ?? {}, dnsCache: {}, smtpState: {}, keyIds: row.keyIds ?? [], keyHealth: row.keyHealth ?? [], emails: [], counts: row.counts ?? {} })) });
}

export async function POST(request: Request) {
  let body: {
    mode?: string;
    provider?: string;
    keyIds?: string[];
    config?: ProviderConfig;
    text?: string;
    label?: string;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const mode: Mode = body.mode === "api" ? "api" : body.mode === "smtp" ? "smtp" : "dns";
  const all = parseEmails(body.text ?? "");
  const cap = MAX_EMAILS[mode];
  const emails = all.slice(0, cap);
  const truncated = all.length > cap;

  if (emails.length === 0) {
    return Response.json({ error: "No email addresses found. Paste a list or upload a .txt/.csv file." }, { status: 400 });
  }

  const config: ProviderConfig = { ...(body.config ?? {}) };

  if (mode === "smtp") {
    const smtp = normalizeSmtpConfig(config.smtp);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(smtp.mailFrom)) {
      return Response.json(
        { error: "Add a valid MAIL FROM address (e.g. verify@yourdomain.com). Mail servers reject probes without a real sender domain." },
        { status: 400 },
      );
    }
    config.smtp = smtp;
    if (smtp.mailFrom.toLowerCase().endsWith("@example.com")) {
      return Response.json(
        { error: "Replace the placeholder MAIL FROM address with a real mailbox on a domain you own before running port 25 checks." },
        { status: 400 },
      );
    }
  }

  let provider: string | null = null;
  let keyHealth: KeyHealthEntry[] = [];
  let label = (body.label ?? "").trim();

  if (mode === "api") {
    provider = (body.provider ?? "").trim();
    if (!isProviderId(provider)) {
      return Response.json({ error: "Choose a provider before starting an API run." }, { status: 400 });
    }
    const meta = providerMeta(provider);
    const ids = Array.isArray(body.keyIds) ? body.keyIds.filter((id) => typeof id === "string") : [];
    const rows = ids.length ? await db.select().from(providerKeys).where(inArray(providerKeys.id, ids)) : [];
    const usable = rows.filter((row) => row.provider === provider && row.status !== "invalid");
    if (usable.length === 0) {
      return Response.json(
        { error: `No usable ${meta.name} keys selected. Add a key and make sure validation succeeds before running.` },
        { status: 400 },
      );
    }
    keyHealth = usable.map((row) => ({ keyId: row.id, label: row.label, state: "ready" as const, detail: "", failures: 0 }));
    if (!label) label = `${meta.name} · ${emails.length} addresses`;
  } else if (mode === "smtp") {
    if (!label) label = `SMTP port-25 check · ${emails.length} addresses`;
  } else if (!label) {
    label = `DNS scan · ${emails.length} addresses`;
  }

  const [job] = await db
    .insert(jobs)
    .values({
      label,
      mode,
      provider,
      providerConfig: config,
      keyIds: mode === "api" ? keyHealth.map((entry) => entry.keyId) : [],
      keyHealth,
      emails,
      dnsCache: {},
      smtpState: {},
      counts: {},
      total: emails.length,
      processed: 0,
      status: "queued",
    })
    .returning();

  return Response.json({ job: toSummary(job), truncated }, { status: 201 });
}
