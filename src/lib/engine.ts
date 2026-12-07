import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { jobItems, jobs, providerKeys, type JobRow } from "@/db/schema";
import { resolveDomain, type DomainIntel } from "@/lib/dns";
import {
  applyDomainIntel,
  bucketOf,
  createBaseResult,
  duplicateCounts,
} from "@/lib/email";
import { verifyWithRotation, type ResolvedKey } from "@/lib/providers";
import { normalizeSmtpConfig, resolveSmtpTargets, verifySmtpMailbox, DEFAULT_SMTP_CONFIG } from "@/lib/smtp";
import type {
  EmailResult,
  JobDetail,
  JobSummary,
  KeyHealthEntry,
  Mode,
  ProviderConfig,
  StepResponse,
} from "@/lib/types";

export const MAX_EMAILS: Record<Mode, number> = { dns: 5000, api: 2000, smtp: 1000 };
/**
 * SMTP batches stay small because every step opens real port-25 sessions; the
 * heavy cooldowns are enforced between batches by `smtpNextDelay`.
 */
export const BATCH_SIZE: Record<Mode, number> = { dns: 30, api: 10, smtp: 10 };

export interface SmtpRunState {
  catchAllDomains: string[];
  domainCounts: Record<string, number>;
  mxHosts: Record<string, string[]>;
  coolDownLevel: number;
  consecutiveBlocks: number;
}

const emptySmtpState = (): SmtpRunState => ({
  catchAllDomains: [],
  domainCounts: {},
  mxHosts: {},
  coolDownLevel: 0,
  consecutiveBlocks: 0,
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Delay before the next SMTP batch. A small pause between batches plus a long
 * cool-down every `batchSize` addresses (default 100) keeps a sender IP out of
 * Spamhaus/ISP blocklists. Escalates when servers start refusing the session.
 */
export function smtpNextDelay(processed: number, total: number, configIn: Parameters<typeof normalizeSmtpConfig>[0], state: SmtpRunState, batchHadBlocks: boolean): number {
  const config = normalizeSmtpConfig(configIn);
  if (processed >= total) return 0;
  const multiplier = config.escalateOnBlocks ? Math.min(3, 1 + state.coolDownLevel * 0.5) : 1;
  const isCoolDownBoundary = processed % config.batchSize < BATCH_SIZE.smtp;
  const base = isCoolDownBoundary ? config.batchDelayMs * multiplier : 2_500;
  const jitter = Math.round(base * 0.1 * Math.random());
  const extra = batchHadBlocks ? 10_000 : 0;
  return Math.min(config.batchDelayMs * 3, Math.round(base + jitter + extra));
}

export { DEFAULT_SMTP_CONFIG };

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function toSummary(row: JobRow): JobSummary {
  return {
    id: row.id,
    label: row.label,
    mode: row.mode === "api" ? "api" : row.mode === "smtp" ? "smtp" : "dns",
    provider: row.provider,
    total: row.total,
    processed: row.processed,
    status: row.status as JobSummary["status"],
    error: row.error,
    counts: row.counts ?? {},
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(Math.max(limit, 1), Math.max(items.length, 1)) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function mergeHealth(shared: KeyHealthEntry[], incoming: KeyHealthEntry[]): void {
  for (const entry of incoming) {
    const existing = shared.find((item) => item.keyId === entry.keyId);
    if (!existing) {
      shared.push({ ...entry });
      continue;
    }
    if (entry.state !== "ready" || existing.state === "ready") {
      existing.state = entry.state;
      existing.detail = entry.detail;
      existing.failures = Math.max(existing.failures, entry.failures);
    }
  }
}

const emptyIntel = (message: string): DomainIntel => ({
  dnsStatus: "error",
  dnsDetail: message,
  mxHosts: [],
  spfStatus: "error",
  spfDetail: message,
  dmarcStatus: "error",
  dmarcDetail: message,
  resolver: "",
  error: message,
});

/** Processes the next batch of a job and returns the fresh results. */
export async function runJobStep(jobId: string): Promise<StepResponse> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new ApiError("Run not found.", 404);
  if (job.status === "completed") {
    return { jobId, processed: job.processed, total: job.total, done: true, status: "completed", items: [], keyHealth: job.keyHealth };
  }
  if (job.status === "failed") {
    return {
      jobId,
      processed: job.processed,
      total: job.total,
      done: true,
      status: "failed",
      items: [],
      keyHealth: job.keyHealth,
      error: job.error ?? "Run failed.",
    };
  }

  const mode: Mode = job.mode === "api" ? "api" : job.mode === "smtp" ? "smtp" : "dns";
  const emails = job.emails ?? [];
  const total = job.total || emails.length;
  const start = job.processed;
  const slice = emails.slice(start, start + BATCH_SIZE[mode]);

  if (slice.length === 0) {
    await db
      .update(jobs)
      .set({ status: "completed", updatedAt: new Date() })
      .where(eq(jobs.id, jobId));
    return { jobId, processed: job.processed, total, done: true, status: "completed", items: [], keyHealth: job.keyHealth };
  }

  const duplicates = duplicateCounts(emails);
  const keyHealth: KeyHealthEntry[] = [...(job.keyHealth ?? [])];
  const config: ProviderConfig = job.providerConfig ?? {};
  const dnsCache = { ...((job.dnsCache ?? {}) as Record<string, DomainIntel>) };
  const smtpState: SmtpRunState = { ...emptySmtpState(), ...((job.smtpState ?? {}) as Partial<SmtpRunState>) };
  let results: EmailResult[] = [];
  let batchHadBlocks = false;

  if (mode === "dns") {
    results = slice.map((email, offset) => {
      const result = createBaseResult(email, start + offset, duplicates, "dns");
      if (!result.syntaxOk || !result.domain) return result;
      const intel = dnsCache[result.domain];
      if (intel) applyDomainIntel(result, intel);
      return result;
    });

    const pendingDomains = [
      ...new Set(
        results
          .filter((result) => result.syntaxOk && result.domain && !dnsCache[result.domain])
          .map((result) => result.domain),
      ),
    ];

    await mapLimit(pendingDomains, 6, async (domain) => {
      try {
        dnsCache[domain] = await resolveDomain(domain);
      } catch (error) {
        dnsCache[domain] = emptyIntel((error as Error).message || "DNS lookup failed");
      }
      return domain;
    });

    results = results.map((result) => {
      if (!result.syntaxOk || !result.domain) return result;
      const intel = dnsCache[result.domain] ?? emptyIntel("DNS lookup did not complete");
      return applyDomainIntel(result, intel);
    });
  } else if (mode === "smtp") {
    const smtpConfig = normalizeSmtpConfig(config.smtp);
    const catchAllDomains = new Set(smtpState.catchAllDomains);
    const domainCounts = { ...smtpState.domainCounts };
    const mxHostsCache = { ...smtpState.mxHosts };
    let previousDomain: string | null = null;

    results = slice.map((email, offset) => createBaseResult(email, start + offset, duplicates, "smtp"));

    for (const result of results) {
      if (!result.syntaxOk || !result.domain) {
        result.smtpStatus = "skipped";
        result.smtpDetail = "Invalid syntax — no SMTP session attempted.";
        continue;
      }

      const used = domainCounts[result.domain] ?? 0;
      if (used >= smtpConfig.perDomainLimit) {
        result.smtpStatus = "skipped";
        result.smtpDetail = `Per-domain safety limit reached (${smtpConfig.perDomainLimit} probes for ${result.domain} in this run). Re-run later to continue.`;
        continue;
      }

      const cachedMx = dnsCache[result.domain]?.mxHosts;
      let hosts = cachedMx && cachedMx.length > 0 ? cachedMx : mxHostsCache[result.domain];
      if (!hosts) {
        hosts = await resolveSmtpTargets(result.domain);
        mxHostsCache[result.domain] = hosts;
      }
      result.mxHosts = hosts;

      if (hosts.length === 0) {
        result.smtpStatus = "unreachable";
        result.smtpDetail = "No MX records — nothing to connect to.";
        result.dnsStatus = "none";
        continue;
      }

      // Pace probes per domain so a single mail server never sees a burst.
      if (previousDomain === result.domain) {
        await sleep(smtpConfig.perDomainDelayMs);
      } else {
        await sleep(400 + Math.round(Math.random() * 600));
      }
      previousDomain = result.domain;

      domainCounts[result.domain] = used + 1;
      const out = await verifySmtpMailbox({
        email: result.email,
        mxHosts: hosts,
        config: smtpConfig,
        catchAllDomains: [...catchAllDomains],
      });

      result.smtpStatus = out.status;
      result.smtpCode = out.code;
      result.smtpHost = out.host;
      result.smtpLatencyMs = out.latencyMs;
      result.smtpDetail = out.detail;
      result.smtpCatchAll = out.catchAll;
      result.dnsStatus = "mx";
      result.dnsDetail = hosts[0] ? `SMTP host: ${hosts[0]}` : "";

      if (out.catchAll) catchAllDomains.add(result.domain);
      if (out.blocked) {
        batchHadBlocks = true;
        smtpState.consecutiveBlocks += 1;
        if (smtpState.consecutiveBlocks >= 3) {
          smtpState.coolDownLevel = Math.min(3, smtpState.coolDownLevel + 1);
          smtpState.consecutiveBlocks = 0;
        }
      } else if (out.status === "accepted" || out.status === "rejected") {
        smtpState.consecutiveBlocks = 0;
        smtpState.coolDownLevel = Math.max(0, smtpState.coolDownLevel - 1);
      }
    }

    smtpState.catchAllDomains = [...catchAllDomains];
    smtpState.domainCounts = domainCounts;
    smtpState.mxHosts = mxHostsCache;
  } else {
    const keyIds = job.keyIds ?? [];
    const keyRows = keyIds.length
      ? await db.select().from(providerKeys).where(inArray(providerKeys.id, keyIds))
      : [];
    const keys: ResolvedKey[] = keyRows
      .filter((row) => row.provider === job.provider)
      .map((row) => ({ id: row.id, label: row.label, secret: row.secret }));

    results = slice.map((email, offset) => createBaseResult(email, start + offset, duplicates, "api"));

    await mapLimit(results, Math.max(1, Math.min(keys.length * 2, 4)), async (result) => {
      if (!result.syntaxOk) {
        result.providerCategory = "skipped";
        result.providerStatus = "skipped";
        result.providerDetail = "Invalid syntax — not sent to provider";
        return result;
      }
      if (!job.provider) {
        result.providerCategory = "error";
        result.providerStatus = "no-provider";
        result.providerDetail = "No provider configured for this run.";
        return result;
      }
      if (keys.length === 0) {
        result.providerCategory = "error";
        result.providerStatus = "no-key";
        result.providerDetail = "No saved API keys were attached to this run. Add a key and start a new run.";
        return result;
      }
      const rotation = await verifyWithRotation(job.provider, result.email, keys, config, keyHealth);
      mergeHealth(keyHealth, rotation.health);
      result.providerStatus = rotation.verdict.status;
      result.providerCategory = rotation.verdict.category;
      result.providerDetail = rotation.verdict.detail || null;
      result.providerKey = rotation.keyLabel;
      result.apiRaw = rotation.verdict.raw;
      if (rotation.verdict.category === "disposable") result.flags.push("api_disposable");
      if (rotation.verdict.category === "risky") result.flags.push("api_risky");
      return result;
    });
  }

  if (results.length > 0) {
    await db.insert(jobItems).values(
      results.map((result) => ({
        jobId,
        rowIndex: result.rowIndex,
        email: result.email,
        domain: result.domain,
        category: bucketOf(result, mode),
        data: result,
      })),
    );
  }

  const counts: Record<string, number> = { ...(job.counts ?? {}) };
  for (const result of results) {
    const bucket = bucketOf(result, mode);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }

  const processed = start + results.length;
  const done = processed >= total;
  const nextDelayMs =
    mode === "smtp" && !done
      ? smtpNextDelay(processed, total, config.smtp, smtpState, batchHadBlocks)
      : 0;

  const updated = await db
    .update(jobs)
    .set({
      processed,
      status: done ? "completed" : "running",
      counts,
      keyHealth,
      dnsCache,
      smtpState: smtpState as unknown as Record<string, unknown>,
      updatedAt: new Date(),
    })
    .where(eq(jobs.id, jobId))
    .returning();

  return {
    jobId,
    processed,
    total,
    done,
    status: (updated[0]?.status as JobSummary["status"]) ?? (done ? "completed" : "running"),
    items: results,
    keyHealth,
    nextDelayMs,
  };
}

export async function getJobDetail(jobId: string): Promise<JobDetail> {
  const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  if (!job) throw new ApiError("Run not found.", 404);
  const items = await db.select().from(jobItems).where(eq(jobItems.jobId, jobId));
  items.sort((a, b) => a.rowIndex - b.rowIndex);
  return {
    ...toSummary(job),
    items: items.map((row) => row.data),
    keyHealth: job.keyHealth ?? [],
    keyIds: job.keyIds ?? [],
  };
}
