import { desc } from "drizzle-orm";
import CheckerApp from "@/components/checker-app";
import { db } from "@/db";
import { jobs, presets, providerKeys } from "@/db/schema";
import { toSummary } from "@/lib/engine";
import type { JobSummary, KeyRecord, PresetRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function Page() {
  let keys: KeyRecord[] = [];
  let presetList: PresetRecord[] = [];
  let recentJobs: JobSummary[] = [];

  try {
    const [keyRows, presetRows, jobRows] = await Promise.all([
      db
        .select({
          id: providerKeys.id,
          provider: providerKeys.provider,
          label: providerKeys.label,
          masked: providerKeys.masked,
          status: providerKeys.status,
          statusMessage: providerKeys.statusMessage,
          lastCheckedAt: providerKeys.lastCheckedAt,
          createdAt: providerKeys.createdAt,
        })
        .from(providerKeys)
        .orderBy(desc(providerKeys.createdAt)),
      db.select().from(presets).orderBy(desc(presets.createdAt)),
      db
        .select({
          id: jobs.id,
          label: jobs.label,
          mode: jobs.mode,
          provider: jobs.provider,
          providerConfig: jobs.providerConfig,
          keyIds: jobs.keyIds,
          keyHealth: jobs.keyHealth,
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
        .limit(8),
    ]);

    keys = keyRows.map((row) => ({
      id: row.id,
      provider: row.provider,
      label: row.label,
      masked: row.masked,
      status: row.status as KeyRecord["status"],
      statusMessage: row.statusMessage,
      lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
    presetList = presetRows.map((row) => ({
      id: row.id,
      name: row.name,
      mode: row.mode === "api" ? "api" : "dns",
      filters: row.filters ?? [],
      createdAt: row.createdAt.toISOString(),
    }));
    recentJobs = jobRows.map((row) =>
      toSummary({
        ...row,
        providerConfig: row.providerConfig ?? {},
        keyIds: row.keyIds ?? [],
        keyHealth: row.keyHealth ?? [],
        emails: [],
        dnsCache: {},
        smtpState: {},
        counts: row.counts ?? {},
      }),
    );
  } catch {
    // Tables are created by drizzle-kit push; render an empty shell until then.
  }

  return <CheckerApp initialKeys={keys} initialPresets={presetList} initialJobs={recentJobs} />;
}
