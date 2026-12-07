import { bucketOf, DNS_STATUS_LABEL } from "@/lib/email";
import type { Category, EmailResult, Mode } from "@/lib/types";

export interface FilterDef {
  id: string;
  label: string;
  hint: string;
}

export interface FilterGroup {
  title: string;
  filters: FilterDef[];
}

type Predicate = (result: EmailResult) => boolean;

const hasFlag = (result: EmailResult, flag: string) => (result.flags as string[]).includes(flag);

const DNS_PREDICATES: Record<string, Predicate> = {
  clean: (r) =>
    bucketOf(r, "dns") === "deliverable" &&
    !r.flags.some((flag) => ["disposable", "role", "typo", "no_mx", "duplicate"].includes(flag)),
  deliverable: (r) => bucketOf(r, "dns") === "deliverable",
  risky: (r) => bucketOf(r, "dns") === "risky",
  invalid: (r) => bucketOf(r, "dns") === "invalid",
  unknown: (r) => bucketOf(r, "dns") === "unknown" || bucketOf(r, "dns") === "error",
  mx: (r) => r.dnsStatus === "mx",
  mx_fallback: (r) => r.dnsStatus === "a",
  no_mx: (r) => r.dnsStatus === "none",
  dns_error: (r) => r.dnsStatus === "error",
  spf_ok: (r) => r.spfStatus === "strict",
  spf_missing: (r) => r.spfStatus === "missing" || r.spfStatus === "multiple",
  spf_weak: (r) => ["soft", "neutral", "permissive"].includes(r.spfStatus),
  dmarc_missing: (r) => r.dmarcStatus === "missing",
  dmarc_enforced: (r) => r.dmarcStatus === "reject" || r.dmarcStatus === "quarantine",
  disposable: (r) => hasFlag(r, "disposable") || hasFlag(r, "api_disposable"),
  role: (r) => hasFlag(r, "role"),
  free: (r) => hasFlag(r, "free"),
  typo: (r) => hasFlag(r, "typo"),
  duplicate: (r) => hasFlag(r, "duplicate"),
  syntax_invalid: (r) => !r.syntaxOk,
};

const API_PREDICATES: Record<string, Predicate> = {
  deliverable: (r) => r.providerCategory === "deliverable",
  risky: (r) => r.providerCategory === "risky",
  invalid: (r) => r.providerCategory === "invalid" || bucketOf(r, "api") === "invalid",
  disposable: (r) => r.providerCategory === "disposable" || hasFlag(r, "api_disposable"),
  unknown: (r) => r.providerCategory === "unknown" || r.providerCategory === "skipped" || r.providerCategory === null,
  error: (r) => r.providerCategory === "error",
  catch_all: (r) => /catch/i.test(r.providerStatus ?? "") || /catch/i.test(r.providerDetail ?? ""),
  role: (r) => hasFlag(r, "role"),
  free: (r) => hasFlag(r, "free"),
  typo: (r) => hasFlag(r, "typo"),
  duplicate: (r) => hasFlag(r, "duplicate"),
  syntax_invalid: (r) => !r.syntaxOk,
};

const SMTP_PREDICATES: Record<string, Predicate> = {
  accepted: (r) => r.smtpStatus === "accepted",
  rejected: (r) => r.smtpStatus === "rejected",
  catch_all: (r) => r.smtpStatus === "catch_all" || r.smtpCatchAll === true,
  greylisted: (r) => r.smtpStatus === "greylisted",
  blocked: (r) => r.smtpStatus === "blocked",
  port_blocked: (r) => r.smtpStatus === "unreachable" || r.smtpStatus === "timeout",
  inconclusive: (r) => r.smtpStatus === "unknown" || r.smtpStatus === "skipped" || !r.smtpStatus,
  disposable: (r) => hasFlag(r, "disposable"),
  role: (r) => hasFlag(r, "role"),
  free: (r) => hasFlag(r, "free"),
  typo: (r) => hasFlag(r, "typo"),
  duplicate: (r) => hasFlag(r, "duplicate"),
  syntax_invalid: (r) => !r.syntaxOk,
};

export const FILTER_GROUPS: Record<Mode, FilterGroup[]> = {
  dns: [
    {
      title: "Verdict",
      filters: [
        { id: "clean", label: "Ready to mail", hint: "MX present and no local red flags" },
        { id: "deliverable", label: "Likely deliverable", hint: "Syntax valid and domain accepts mail" },
        { id: "risky", label: "Review", hint: "Role account, typo or other risk" },
        { id: "invalid", label: "Invalid", hint: "Bad syntax or no mail server" },
        { id: "unknown", label: "DNS error", hint: "Lookup failed, retry later" },
      ],
    },
    {
      title: "Mail records",
      filters: [
        { id: "mx", label: "MX found", hint: "Domain publishes MX records" },
        { id: "mx_fallback", label: "A-record fallback", hint: "No MX but an A/AAAA record exists" },
        { id: "no_mx", label: "No MX", hint: "Domain cannot receive mail" },
        { id: "spf_ok", label: "SPF -all", hint: "Strict SPF policy" },
        { id: "spf_weak", label: "Weak SPF", hint: "~all, ?all or +all" },
        { id: "spf_missing", label: "No / multiple SPF", hint: "No SPF published or conflicting records" },
        { id: "dmarc_missing", label: "No DMARC", hint: "No DMARC record at _dmarc" },
        { id: "dmarc_enforced", label: "DMARC enforced", hint: "p=quarantine or p=reject" },
      ],
    },
    {
      title: "List hygiene",
      filters: [
        { id: "duplicate", label: "Duplicates", hint: "Address appears more than once" },
        { id: "role", label: "Role accounts", hint: "info@, sales@, noreply@…" },
        { id: "disposable", label: "Disposable", hint: "Temporary mailbox providers" },
        { id: "free", label: "Free provider", hint: "Gmail, Outlook, Yahoo…" },
        { id: "typo", label: "Typo suspect", hint: "Near-miss domain detected" },
        { id: "syntax_invalid", label: "Bad syntax", hint: "Fails RFC-style syntax checks" },
      ],
    },
  ],
  smtp: [
    {
      title: "SMTP verdict",
      filters: [
        { id: "accepted", label: "Mailbox exists", hint: "MX accepted RCPT TO for this address" },
        { id: "rejected", label: "Mailbox rejected", hint: "MX answered 5xx — address does not exist" },
        { id: "catch_all", label: "Catch-all", hint: "Domain accepts every address, verdict inconclusive" },
        { id: "greylisted", label: "Greylisted", hint: "Temporary 4xx rejection — retry later" },
        { id: "blocked", label: "IP blocked", hint: "Server refused the session (421 / blocklist)" },
        { id: "port_blocked", label: "Port 25 blocked", hint: "Could not open a TCP session to the MX" },
        { id: "inconclusive", label: "Inconclusive", hint: "No definitive SMTP answer" },
      ],
    },
    {
      title: "Signals",
      filters: [
        { id: "disposable", label: "Disposable", hint: "Temporary mailbox providers" },
        { id: "role", label: "Role accounts", hint: "info@, sales@, noreply@…" },
        { id: "free", label: "Free provider", hint: "Gmail, Outlook, Yahoo…" },
        { id: "typo", label: "Typo suspect", hint: "Near-miss domain detected" },
        { id: "duplicate", label: "Duplicates", hint: "Address appears more than once" },
        { id: "syntax_invalid", label: "Bad syntax", hint: "No SMTP session attempted" },
      ],
    },
  ],
  api: [
    {
      title: "Provider verdict",
      filters: [
        { id: "deliverable", label: "Valid / deliverable", hint: "Provider says the mailbox exists" },
        { id: "risky", label: "Risky / catch-all", hint: "Accept-all or low confidence" },
        { id: "invalid", label: "Invalid", hint: "Provider says undeliverable" },
        { id: "disposable", label: "Disposable", hint: "Provider flagged a throwaway domain" },
        { id: "unknown", label: "Unknown / skipped", hint: "No definitive verdict" },
        { id: "error", label: "API error", hint: "Request failed — see diagnostics" },
      ],
    },
    {
      title: "Signals",
      filters: [
        { id: "catch_all", label: "Catch-all signal", hint: "Status or detail mentions catch-all" },
        { id: "role", label: "Role accounts", hint: "Detected locally" },
        { id: "duplicate", label: "Duplicates", hint: "Address appears more than once" },
        { id: "syntax_invalid", label: "Bad syntax", hint: "Never sent to the provider" },
      ],
    },
  ],
};

const ALL_DEFS: Record<Mode, Map<string, FilterDef>> = {
  dns: new Map(FILTER_GROUPS.dns.flatMap((group) => group.filters.map((f) => [f.id, f] as const))),
  api: new Map(FILTER_GROUPS.api.flatMap((group) => group.filters.map((f) => [f.id, f] as const))),
  smtp: new Map(FILTER_GROUPS.smtp.flatMap((group) => group.filters.map((f) => [f.id, f] as const))),
};

export function filterLabel(mode: Mode, id: string): string {
  return ALL_DEFS[mode].get(id)?.label ?? id;
}

export function matchesFilter(result: EmailResult, mode: Mode, filterId: string): boolean {
  const predicates = mode === "dns" ? DNS_PREDICATES : mode === "smtp" ? SMTP_PREDICATES : API_PREDICATES;
  const predicate = predicates[filterId];
  return predicate ? predicate(result) : true;
}

export function filterResults(
  results: EmailResult[],
  mode: Mode,
  filters: string[],
  query = "",
): EmailResult[] {
  const needle = query.trim().toLowerCase();
  return results.filter((result) => {
    for (const filter of filters) {
      if (!matchesFilter(result, mode, filter)) return false;
    }
    if (!needle) return true;
    return (
      result.email.toLowerCase().includes(needle) ||
      result.domain.includes(needle) ||
      (result.providerStatus ?? "").toLowerCase().includes(needle)
    );
  });
}

const TONE_BY_CATEGORY: Record<Category, string> = {
  deliverable: "text-emerald-300",
  risky: "text-amber-300",
  invalid: "text-rose-300",
  disposable: "text-amber-300",
  unknown: "text-slate-300",
  error: "text-rose-300",
  skipped: "text-slate-400",
};

export interface SummaryCard {
  key: string;
  label: string;
  value: number;
  tone: string;
  hint: string;
}

export function summarize(results: EmailResult[], mode: Mode): SummaryCard[] {
  const count = (predicate: Predicate) => results.filter(predicate).length;
  if (mode === "smtp") {
    return [
      { key: "total", label: "Checked", value: results.length, tone: "text-white", hint: "Addresses probed over SMTP" },
      { key: "accepted", label: "Mailbox exists", value: count(SMTP_PREDICATES.accepted), tone: TONE_BY_CATEGORY.deliverable, hint: "RCPT TO accepted" },
      { key: "rejected", label: "Rejected", value: count(SMTP_PREDICATES.rejected), tone: TONE_BY_CATEGORY.invalid, hint: "5xx — suppress these" },
      { key: "catch_all", label: "Catch-all", value: count(SMTP_PREDICATES.catch_all), tone: TONE_BY_CATEGORY.risky, hint: "Domain accepts everything" },
      { key: "greylisted", label: "Greylisted", value: count(SMTP_PREDICATES.greylisted), tone: TONE_BY_CATEGORY.risky, hint: "Temporary 4xx" },
      { key: "blocked", label: "IP blocked", value: count(SMTP_PREDICATES.blocked), tone: TONE_BY_CATEGORY.error, hint: "Server refused the session" },
      { key: "port_blocked", label: "Port 25 blocked", value: count(SMTP_PREDICATES.port_blocked), tone: TONE_BY_CATEGORY.error, hint: "No TCP session possible" },
      { key: "duplicate", label: "Duplicates", value: count(SMTP_PREDICATES.duplicate), tone: "text-sky-300", hint: "Repeated addresses" },
    ];
  }
  if (mode === "api") {
    return [
      { key: "total", label: "Checked", value: results.length, tone: "text-white", hint: "Addresses in this run" },
      { key: "deliverable", label: "Valid", value: count(API_PREDICATES.deliverable), tone: TONE_BY_CATEGORY.deliverable, hint: "Provider verdict: deliverable" },
      { key: "risky", label: "Risky", value: count(API_PREDICATES.risky), tone: TONE_BY_CATEGORY.risky, hint: "Catch-all or low confidence" },
      { key: "invalid", label: "Invalid", value: count(API_PREDICATES.invalid), tone: TONE_BY_CATEGORY.invalid, hint: "Suppress these" },
      { key: "disposable", label: "Disposable", value: count(API_PREDICATES.disposable), tone: TONE_BY_CATEGORY.disposable, hint: "Throwaway domains" },
      { key: "unknown", label: "Unknown", value: count(API_PREDICATES.unknown), tone: TONE_BY_CATEGORY.unknown, hint: "No definitive verdict" },
      { key: "error", label: "API errors", value: count(API_PREDICATES.error), tone: TONE_BY_CATEGORY.error, hint: "Inspect the response" },
      { key: "duplicate", label: "Duplicates", value: count(API_PREDICATES.duplicate), tone: "text-sky-300", hint: "Repeated addresses" },
    ];
  }
  return [
    { key: "total", label: "Checked", value: results.length, tone: "text-white", hint: "Addresses in this run" },
    { key: "clean", label: "Ready to mail", value: count(DNS_PREDICATES.clean), tone: TONE_BY_CATEGORY.deliverable, hint: "MX + no local red flags" },
    { key: "mx", label: "MX found", value: count(DNS_PREDICATES.mx), tone: "text-sky-300", hint: "Domain accepts mail" },
    { key: "no_mx", label: "No mail server", value: count(DNS_PREDICATES.no_mx), tone: TONE_BY_CATEGORY.invalid, hint: "No MX/A/AAAA" },
    { key: "dns_error", label: "DNS errors", value: count(DNS_PREDICATES.dns_error), tone: "text-rose-300", hint: "Resolver failed" },
    { key: "spf_missing", label: "Missing SPF", value: count(DNS_PREDICATES.spf_missing), tone: "text-amber-300", hint: "No or conflicting SPF" },
    { key: "dmarc_missing", label: "Missing DMARC", value: count(DNS_PREDICATES.dmarc_missing), tone: "text-amber-300", hint: "Send with no DMARC policy" },
    { key: "duplicate", label: "Duplicates", value: count(DNS_PREDICATES.duplicate), tone: "text-sky-300", hint: "Repeated addresses" },
  ];
}

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""').replace(/[\r\n]+/g, " ")}"`;
};

const FLAG_LABEL: Record<string, string> = {
  duplicate: "duplicate",
  role: "role-based",
  disposable: "disposable",
  free: "free-provider",
  typo: "possible-typo",
  no_mx: "no-mail-server",
  spf_missing: "no-spf",
  dmarc_missing: "no-dmarc",
  api_disposable: "api-disposable",
  api_risky: "api-risky",
};

export function buildCsv(results: EmailResult[], mode: Mode, meta: { jobId?: string; provider?: string | null; generatedAt?: string }): string {
  const headers = [
    "email", "verdict", "syntax", "syntax_issues", "domain",
    "dns_status", "dns_detail", "mx_hosts",
    "spf_status", "spf_detail", "dmarc_status", "dmarc_detail",
    "provider_status", "provider_category", "provider_detail", "provider_key",
    "smtp_status", "smtp_code", "smtp_host", "smtp_latency_ms", "smtp_detail",
    "flags", "notes", "row_index",
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const result of results) {
    const flags = result.flags.map((flag) => FLAG_LABEL[flag] ?? flag);
    lines.push(
      [
        result.email,
        bucketOf(result, mode),
        result.syntaxOk ? "valid" : "invalid",
        result.syntaxReasons.join(" | "),
        result.domain,
        DNS_STATUS_LABEL[result.dnsStatus],
        result.dnsDetail,
        result.mxHosts.join(" "),
        result.spfStatus,
        result.spfDetail,
        result.dmarcStatus,
        result.dmarcDetail,
        result.providerStatus ?? "",
        result.providerCategory ?? "",
        result.providerDetail ?? "",
        result.providerKey ?? "",
        result.smtpStatus ?? "",
        result.smtpCode ?? "",
        result.smtpHost ?? "",
        result.smtpLatencyMs ?? "",
        result.smtpDetail ?? "",
        flags.join("|"),
        result.notes.join(" | "),
        result.rowIndex + 1,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const trailer = [
    "",
    ["# run", meta.jobId ?? "", meta.provider ?? "", meta.generatedAt ?? new Date().toISOString()]
      .map(csvCell)
      .join(","),
  ];
  return `\uFEFF${[...lines, ...trailer].join("\r\n")}`;
}
