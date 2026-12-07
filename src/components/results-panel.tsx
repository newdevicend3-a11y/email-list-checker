"use client";

import { Fragment, useMemo, useState } from "react";
import { providerMeta } from "@/lib/provider-meta";
import { bucketOf, categoryTone } from "@/lib/email";
import { FILTER_GROUPS, filterResults, matchesFilter, summarize } from "@/lib/filters";
import type { Category, EmailResult, ExportPayload, JobSummary, KeyHealthEntry, Mode, PresetRecord } from "@/lib/types";
import {
  Badge,
  BTN_GHOST,
  BTN_PRIMARY,
  BTN_SECONDARY,
  Card,
  cn,
  Dot,
  Icon,
  INPUT,
  Spinner,
  StepHeader,
  type Tone,
} from "@/components/ui";

export interface Notice {
  tone: "ok" | "warn" | "bad" | "info";
  message: string;
}

const BUCKET_LABEL: Record<Category, string> = {
  deliverable: "Valid",
  risky: "Risky",
  invalid: "Invalid",
  disposable: "Disposable",
  unknown: "Unknown",
  error: "Error",
  skipped: "Skipped",
};

const noticeTone: Record<Notice["tone"], Tone> = {
  ok: "ok",
  warn: "warn",
  bad: "bad",
  info: "info",
};

const dnsTone = (status: EmailResult["dnsStatus"]): Tone =>
  status === "mx" ? "ok" : status === "a" ? "warn" : status === "error" ? "bad" : status === "none" ? "bad" : "neutral";

const spfTone = (status: EmailResult["spfStatus"]): Tone =>
  status === "strict" ? "ok" : ["soft", "neutral", "permissive", "multiple"].includes(status) ? "warn" : status === "missing" ? "warn" : status === "error" ? "bad" : "neutral";

const dmarcTone = (status: EmailResult["dmarcStatus"]): Tone =>
  status === "reject" || status === "quarantine" ? "ok" : status === "none" ? "warn" : status === "missing" ? "warn" : status === "error" ? "bad" : "neutral";

const FLAG_LABEL: Record<string, string> = {
  duplicate: "Duplicate",
  role: "Role",
  disposable: "Disposable",
  free: "Free",
  typo: "Typo?",
  no_mx: "No MX",
  spf_missing: "No SPF",
  dmarc_missing: "No DMARC",
  api_disposable: "Disposable",
  api_risky: "Risky",
};

const FLAG_TONE: Record<string, Tone> = {
  duplicate: "info",
  role: "info",
  disposable: "warn",
  free: "neutral",
  typo: "warn",
  no_mx: "bad",
  spf_missing: "warn",
  dmarc_missing: "warn",
  api_disposable: "warn",
  api_risky: "warn",
};

const statusTone = (status: JobSummary["status"]): Tone =>
  status === "completed" ? "ok" : status === "running" ? "info" : status === "failed" ? "bad" : "neutral";

interface Props {
  mode: Mode;
  job: JobSummary | null;
  results: EmailResult[];
  running: boolean;
  progress: { processed: number; total: number };
  filters: string[];
  onToggleFilter: (id: string) => void;
  onClearFilters: () => void;
  query: string;
  onQuery: (value: string) => void;
  presets: PresetRecord[];
  onApplyPreset: (preset: PresetRecord) => void;
  onDeletePreset: (id: string) => void;
  onSavePreset: (name: string) => Promise<void> | void;
  onSendToTelegram: (scope: "filtered" | "all") => Promise<void>;
  telegramReady: boolean;
  sendingDelivery: boolean;
  history: JobSummary[];
  onOpenJob: (id: string) => void;
  onDeleteJob: (id: string) => void;
  notice: Notice | null;
  onLoadSample: () => void;
  keyHealth: KeyHealthEntry[];
  onClearResults: () => void;
  busyPresets: boolean;
  coolDownSeconds?: number;
}

export default function ResultsPanel(props: Props) {
  const {
    mode,
    job,
    results,
    running,
    progress,
    filters,
    onToggleFilter,
    onClearFilters,
    query,
    onQuery,
    presets,
    onApplyPreset,
    onDeletePreset,
    onSavePreset,
    onSendToTelegram,
    telegramReady,
    sendingDelivery,
    history,
    onOpenJob,
    onDeleteJob,
    notice,
    onLoadSample,
    keyHealth,
    onClearResults,
    busyPresets,
    coolDownSeconds = 0,
  } = props;

  const [expanded, setExpanded] = useState<number | null>(null);
  const [visible, setVisible] = useState(120);
  const [presetName, setPresetName] = useState("");
  const [exportState, setExportState] = useState<{
    status: "idle" | "loading" | "ready" | "error";
    payload?: ExportPayload;
    error?: string;
    blocked?: boolean;
  }>({ status: "idle" });
  const [copied, setCopied] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);

  const cards = useMemo(() => summarize(results, mode), [results, mode]);
  const filtered = useMemo(() => filterResults(results, mode, filters, query), [results, mode, filters, query]);
  const filterCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const group of FILTER_GROUPS[mode]) {
      for (const filter of group.filters) {
        counts[filter.id] = results.filter((result) => matchesFilter(result, mode, filter.id)).length;
      }
    }
    return counts;
  }, [results, mode]);

  const rows = filtered.slice(0, visible);
  const percentage = progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;
  const modePresets = presets.filter((preset) => preset.mode === mode);
  const providerName = job?.provider ? providerMeta(job.provider).name : null;
  const canExport = Boolean(job) && results.length > 0 && !running;

  const buildExport = async (scope: "filtered" | "all"): Promise<ExportPayload> => {
    if (!job) throw new Error("Run a check first so there is something to export.");
    const res = await fetch(`/api/jobs/${job.id}/export`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scope, filters, query }),
    });
    const data = (await res.json()) as ExportPayload & { error?: string };
    if (!res.ok || data.error) throw new Error(data.error ?? "The export could not be generated.");
    if (data.rows === 0) throw new Error("No rows match the current filters, so the file would be empty.");
    return data;
  };

  const downloadCsv = (payload: ExportPayload): boolean => {
    try {
      const blob = new Blob([payload.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = payload.filename;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      return true;
    } catch {
      return false;
    }
  };

  const runExport = async (scope: "filtered" | "all") => {
    setCopied(false);
    setExportState({ status: "loading" });
    try {
      const payload = await buildExport(scope);
      const inFrame = window.self !== window.top;
      const started = downloadCsv(payload);
      setExportState({ status: "ready", payload, blocked: !started || inFrame });
    } catch (error) {
      setExportState({ status: "error", error: (error as Error).message });
    }
  };

  const copyCsv = async () => {
    if (!exportState.payload) return;
    try {
      await navigator.clipboard.writeText(exportState.payload.csv);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const exportLink = (scope: "filtered" | "all") => {
    if (!job) return "#";
    const params = new URLSearchParams({ scope });
    if (filters.length > 0) params.set("filters", filters.join(","));
    if (query.trim()) params.set("q", query.trim());
    return `/api/jobs/${job.id}/export?${params.toString()}`;
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={cn(
            "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm",
            notice.tone === "bad"
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : notice.tone === "warn"
                ? "border-amber-200 bg-amber-50 text-amber-800"
                : notice.tone === "ok"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-sky-200 bg-sky-50 text-sky-800",
          )}
        >
          <Icon name={notice.tone === "ok" ? "check" : "alert"} className="mt-0.5 size-4 shrink-0" />
          <p className="leading-relaxed">{notice.message}</p>
        </div>
      )}

      <Card>
        <StepHeader
          title={job?.label ?? "Results"}
          subtitle={
            job
              ? `${job.mode === "dns" ? "DNS intelligence" : providerName} · ${job.processed}/${job.total} checked · ${new Date(job.createdAt).toLocaleString()}`
              : "Run a check to populate the table, or open a previous run below."
          }
          right={
            <div className="flex flex-col items-end gap-1.5">
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <Badge tone={statusTone(job?.status ?? "queued")}>
                  <Dot tone={statusTone(job?.status ?? "queued")} pulse={running} />
                  {running ? "Running" : job ? job.status : "Idle"}
                </Badge>
                {results.length > 0 && <Badge tone="neutral">{results.length} rows</Badge>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                <button
                  type="button"
                  className={cn(BTN_PRIMARY, "px-2.5 py-1.5 text-xs")}
                  onClick={() => void runExport("filtered")}
                  disabled={!canExport || exportState.status === "loading"}
                >
                  {exportState.status === "loading" ? <Spinner className="size-3.5" /> : <Icon name="download" className="size-3.5" />}
                  Export filtered{filters.length > 0 ? ` (${filtered.length})` : ""}
                </button>
                <button
                  type="button"
                  className={cn(BTN_SECONDARY, "px-2.5 py-1.5 text-xs")}
                  onClick={() => void runExport("all")}
                  disabled={!canExport || exportState.status === "loading"}
                >
                  <Icon name="download" className="size-3.5" />
                  Export all{results.length > 0 ? ` (${results.length})` : ""}
                </button>
                <button
                  type="button"
                  className={cn(BTN_SECONDARY, "border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-700 hover:border-sky-300 hover:bg-sky-100")}
                  onClick={() => void onSendToTelegram("filtered")}
                  disabled={!canExport || !telegramReady || sendingDelivery}
                  title={telegramReady ? "Send the filtered list to Telegram (free)" : "Connect Telegram in the delivery panel first"}
                >
                  {sendingDelivery ? <Spinner className="size-3.5" /> : <Icon name="mail" className="size-3.5" />}
                  Send to Telegram
                </button>
                <button type="button" className={cn(BTN_GHOST, "px-2 py-1")} onClick={onClearResults} disabled={running || results.length === 0}>
                  <Icon name="trash" className="size-3.5" />
                  Clear
                </button>
              </div>
            </div>
          }
        />

        {exportState.status !== "idle" && (
          <div className="animate-rise border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
            {exportState.status === "loading" && (
              <p className="flex items-center gap-2 text-xs text-slate-500">
                <Spinner className="size-3.5 text-emerald-600" /> Preparing your CSV…
              </p>
            )}
            {exportState.status === "error" && (
              <div className="flex items-start justify-between gap-2">
                <p className="flex items-start gap-1.5 text-xs leading-relaxed text-rose-700">
                  <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
                  {exportState.error}
                </p>
                <button type="button" className={cn(BTN_GHOST, "px-1.5 py-0.5")} onClick={() => setExportState({ status: "idle" })} aria-label="Dismiss export message">
                  <Icon name="x" className="size-3.5" />
                </button>
              </div>
            )}
            {exportState.status === "ready" && exportState.payload && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                      <Icon name="check" className="size-3.5" />
                      {exportState.payload.rows} row{exportState.payload.rows === 1 ? "" : "s"} ready
                      <span className="mono truncate text-[10.5px] font-normal text-slate-400">{exportState.payload.filename}</span>
                    </p>
                    {exportState.blocked && (
                      <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-500">
                        This preview runs inside a restricted frame, so the browser may silently block downloads. Use{" "}
                        <b>Copy CSV</b> (paste into a .csv file) or <b>Open in new tab</b> — or send it to Telegram.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" className={cn(BTN_SECONDARY, "px-2 py-1 text-[11px]")} onClick={() => { if (exportState.payload) downloadCsv(exportState.payload); }}>
                      <Icon name="download" className="size-3" /> Download again
                    </button>
                    <button type="button" className={cn(BTN_SECONDARY, "px-2 py-1 text-[11px]")} onClick={() => void copyCsv()}>
                      <Icon name="copy" className="size-3" /> {copied ? "Copied!" : "Copy CSV"}
                    </button>
                    <a className={cn(BTN_SECONDARY, "px-2 py-1 text-[11px]")} href={exportLink("filtered")} target="_blank" rel="noreferrer">
                      Open in new tab
                    </a>
                    <button type="button" className={cn(BTN_GHOST, "px-1.5 py-0.5")} onClick={() => setExportState({ status: "idle" })} aria-label="Dismiss export message">
                      <Icon name="x" className="size-3.5" />
                    </button>
                  </div>
                </div>
                <textarea
                  readOnly
                  value={exportState.payload.csv}
                  onFocus={(event) => event.currentTarget.select()}
                  className="mono h-20 w-full resize-y rounded-md border border-slate-200 bg-white p-2 text-[10px] leading-relaxed text-slate-500 outline-none"
                  aria-label="CSV preview"
                />
              </div>
            )}
          </div>
        )}

        {running && coolDownSeconds > 0 && (
          <div className="flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-[11.5px] leading-relaxed text-amber-800">
            <Icon name="shield" className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <b>Cooling down for {Math.floor(coolDownSeconds / 60)}:{String(coolDownSeconds % 60).padStart(2, "0")}</b> — SMTP
              probing is paused after a batch to protect this server&apos;s IP reputation (Spamhaus / ISP throttling). Leave
              this tab open; the run resumes automatically.
            </span>
          </div>
        )}

        {running && (
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-500">
              <span className="inline-flex items-center gap-2">
                <Spinner className="size-3.5 text-emerald-600" />
                Checking {progress.processed} of {progress.total || "…"}
              </span>
              <span className="mono">{percentage}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-300" style={{ width: `${percentage}%` }} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4">
          {cards.map((card) => (
            <div key={card.key} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
              <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-500" title={card.hint}>
                {card.label}
              </div>
              <div className={cn("mt-0.5 text-xl font-semibold tabular-nums", card.tone)}>{card.value}</div>
            </div>
          ))}
        </div>

        {mode === "api" && keyHealth.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 px-4 py-2.5">
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] uppercase tracking-wide text-slate-500">
              <Icon name="key" className="size-3" /> Key pool
            </span>
            {keyHealth.map((entry) => (
              <Badge
                key={entry.keyId}
                tone={entry.state === "ready" ? "ok" : entry.state === "auth_failed" ? "bad" : "warn"}
                title={entry.detail || entry.state}
              >
                {entry.label}: {entry.state.replace(/_/g, " ")}
              </Badge>
            ))}
          </div>
        )}
      </Card>

      <Card>
        <div className="space-y-3 border-b border-slate-100 p-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative w-full lg:max-w-xs">
              <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(event) => {
                  onQuery(event.target.value);
                  setVisible(120);
                }}
                placeholder="Search email, domain or status"
                className={cn(INPUT, "pl-8 text-xs")}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase tracking-wide text-slate-500">Filters</span>
              <button type="button" className={cn(BTN_GHOST, "border border-slate-200")} onClick={onClearFilters} disabled={filters.length === 0}>
                Clear ({filters.length})
              </button>
              <button
                type="button"
                className={cn(BTN_GHOST, "border border-emerald-200 text-emerald-700 hover:bg-emerald-50")}
                disabled={filters.length === 0 || busyPresets}
                onClick={() => setSavingPreset((value) => !value)}
              >
                <Icon name="spark" className="size-3.5" /> Save preset
              </button>
            </div>
          </div>

          {savingPreset && (
            <form
              className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!presetName.trim()) return;
                await onSavePreset(presetName.trim());
                setPresetName("");
                setSavingPreset(false);
              }}
            >
              <input
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                placeholder="Preset name (e.g. Suppress in ESP)"
                className={cn(INPUT, "max-w-xs flex-1 text-xs")}
                maxLength={60}
              />
              <button type="submit" className={cn(BTN_PRIMARY, "px-2.5 py-1.5 text-xs")} disabled={busyPresets || !presetName.trim()}>
                {busyPresets ? <Spinner className="size-3.5" /> : <Icon name="check" className="size-3.5" />} Save
              </button>
              <button type="button" className={cn(BTN_GHOST)} onClick={() => setSavingPreset(false)}>
                Cancel
              </button>
            </form>
          )}

          <div className="space-y-2">
            {FILTER_GROUPS[mode].map((group) => (
              <div key={group.title} className="flex flex-wrap items-center gap-1.5">
                <span className="w-full text-[10px] font-semibold uppercase tracking-widest text-slate-500 sm:w-24">{group.title}</span>
                {group.filters.map((filter) => {
                  const active = filters.includes(filter.id);
                  const count = filterCounts[filter.id] ?? 0;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      title={filter.hint}
                      onClick={() => {
                        onToggleFilter(filter.id);
                        setVisible(120);
                      }}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition",
                        active
                          ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                          : count === 0
                            ? "border-slate-100 bg-slate-50/60 text-slate-500 hover:border-slate-300 hover:text-slate-600"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900",
                      )}
                    >
                      {filter.label}
                      <span className={cn("mono text-[10px]", active ? "text-emerald-600" : "text-slate-500")}>{count}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {modePresets.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Presets</span>
              {modePresets.map((preset) => (
                <span key={preset.id} className="inline-flex items-center overflow-hidden rounded-full border border-violet-200 bg-violet-50">
                  <button
                    type="button"
                    className="px-2.5 py-1 text-[11px] font-medium text-violet-800 transition hover:bg-violet-50"
                    onClick={() => {
                      onApplyPreset(preset);
                      setVisible(120);
                    }}
                    title={preset.filters.join(", ")}
                  >
                    {preset.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete preset ${preset.name}`}
                    className="px-1.5 py-1 text-violet-400 transition hover:bg-violet-50 hover:text-slate-900"
                    onClick={() => onDeletePreset(preset.id)}
                  >
                    <Icon name="x" className="size-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {results.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl border border-emerald-400/20 bg-emerald-50 text-emerald-700">
              <Icon name="mail" className="size-6" />
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">No results yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-slate-500">
                Paste a list on the left and run the checks — DNS, a provider API, or direct port 25 probes. Every run is saved so you
                can revisit, filter and export it later.
              </p>
            </div>
            <button type="button" className={cn(BTN_SECONDARY, "text-xs")} onClick={onLoadSample}>
              <Icon name="flask" className="size-3.5" /> Load sample list
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-700">No rows match these filters</p>
            <p className="mt-1 text-xs text-slate-500">Remove a filter or clear the search to see more rows.</p>
            <button type="button" className={cn(BTN_SECONDARY, "mt-3 text-xs")} onClick={() => { onClearFilters(); onQuery(""); }}>
              Reset filters
            </button>
          </div>
        ) : (
          <>
            <div className="max-h-[620px] overflow-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50/95 text-[10px] uppercase tracking-widest text-slate-500 backdrop-blur">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Address</th>
                    <th className="px-3 py-2 font-semibold">Verdict</th>
                    <th className="px-3 py-2 font-semibold">
                    {mode === "api" ? "Provider result" : mode === "smtp" ? "Port 25 result" : "Mail records"}
                  </th>
                    <th className="px-3 py-2 font-semibold">Signals</th>
                    <th className="hidden px-3 py-2 font-semibold xl:table-cell">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((result) => {
                    const bucket = bucketOf(result, mode);
                    const isOpen = expanded === result.rowIndex;
                    const detail =
                      mode === "api"
                        ? result.providerDetail ?? (result.providerKey ? `via ${result.providerKey}` : "—")
                        : mode === "smtp"
                          ? [result.smtpDetail, result.smtpHost].filter(Boolean).join(" · ") || "—"
                          : [result.dnsDetail, result.spfDetail, result.dmarcDetail].filter(Boolean).join(" · ");
                    return (
                      <Fragment key={result.rowIndex}>
                        <tr
                          key={`${result.rowIndex}-row`}
                          onClick={() => setExpanded(isOpen ? null : result.rowIndex)}
                          className={cn("cursor-pointer align-top transition hover:bg-slate-50", isOpen && "bg-slate-100")}
                        >
                          <td className="max-w-[260px] px-3 py-2">
                            <div className="mono truncate text-[12.5px] text-slate-800" title={result.email}>
                              {result.email}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] text-slate-500">
                              <span className="truncate">{result.domain || "invalid address"}</span>
                              <span className="text-slate-700">·</span>
                              <span className="mono">#{result.rowIndex + 1}</span>
                              {result.providerKey && mode === "api" && (
                                <>
                                  <span className="text-slate-700">·</span>
                                  <span className="inline-flex items-center gap-0.5 text-slate-500">
                                    <Icon name="key" className="size-2.5" />
                                    {result.providerKey}
                                  </span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <Badge tone={categoryTone(bucket)}>{BUCKET_LABEL[bucket]}</Badge>
                          </td>
                          <td className="px-3 py-2">
                            {mode === "smtp" ? (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge
                                    tone={
                                      result.smtpStatus === "accepted"
                                        ? "ok"
                                        : result.smtpStatus === "rejected"
                                          ? "bad"
                                          : ["catch_all", "greylisted"].includes(result.smtpStatus ?? "")
                                            ? "warn"
                                            : ["blocked", "unreachable", "timeout"].includes(result.smtpStatus ?? "")
                                              ? "bad"
                                              : "neutral"
                                    }
                                  >
                                    {result.smtpStatus === "accepted"
                                      ? "Mailbox exists"
                                      : result.smtpStatus === "rejected"
                                        ? "Rejected"
                                        : result.smtpStatus === "catch_all"
                                          ? "Catch-all"
                                          : result.smtpStatus === "greylisted"
                                            ? "Greylisted"
                                            : result.smtpStatus === "blocked"
                                              ? "IP blocked"
                                              : result.smtpStatus === "unreachable"
                                                ? "Port 25 blocked"
                                                : result.smtpStatus === "timeout"
                                                  ? "Timeout"
                                                  : result.smtpStatus === "skipped"
                                                    ? "Skipped"
                                                    : "Inconclusive"}
                                  </Badge>
                                  {typeof result.smtpCode === "number" && <Badge tone="neutral">{result.smtpCode}</Badge>}
                                  {typeof result.smtpLatencyMs === "number" && result.smtpLatencyMs > 0 && (
                                    <span className="mono text-[10px] text-slate-400">{result.smtpLatencyMs} ms</span>
                                  )}
                                </div>
                                <div className="max-w-[200px] truncate text-[10.5px] text-slate-500" title={result.smtpDetail ?? ""}>
                                  {result.smtpHost ?? result.smtpDetail ?? "No session"}
                                </div>
                              </div>
                            ) : mode === "api" ? (
                              <div className="space-y-1">
                                <Badge tone={result.providerStatus ? "neutral" : "neutral"}>{result.providerStatus ?? "—"}</Badge>
                                <div className="max-w-[190px] truncate text-[10.5px] text-slate-500" title={result.providerDetail ?? ""}>
                                  {result.providerDetail || "No provider detail"}
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge tone={dnsTone(result.dnsStatus)}>{result.dnsStatus === "mx" ? "MX" : result.dnsStatus === "a" ? "A only" : result.dnsStatus === "none" ? "No MX" : result.dnsStatus}</Badge>
                                <Badge tone={spfTone(result.spfStatus)}>{result.spfStatus === "skipped" ? "SPF —" : `SPF ${result.spfStatus}`}</Badge>
                                <Badge tone={dmarcTone(result.dmarcStatus)}>{result.dmarcStatus === "skipped" ? "DMARC —" : `DMARC ${result.dmarcStatus}`}</Badge>
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex max-w-[170px] flex-wrap gap-1">
                              {result.flags.length === 0 ? (
                                <span className="text-[11px] text-slate-500">clean</span>
                              ) : (
                                result.flags.slice(0, 4).map((flag) => (
                                  <Badge key={flag} tone={FLAG_TONE[flag] ?? "neutral"}>
                                    {FLAG_LABEL[flag] ?? flag}
                                  </Badge>
                                ))
                              )}
                              {result.flags.length > 4 && <Badge tone="neutral">+{result.flags.length - 4}</Badge>}
                            </div>
                          </td>
                          <td className="hidden max-w-[260px] px-3 py-2 text-[11px] leading-relaxed text-slate-500 xl:table-cell">
                            <span className="line-clamp-2" title={detail}>
                              {detail || "—"}
                            </span>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr key={`${result.rowIndex}-detail`} className="bg-white">
                            <td colSpan={5} className="px-3 py-3">
                              <div className="grid gap-3 lg:grid-cols-2">
                                <div className="space-y-1.5 text-[11.5px]">
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">Syntax</span>
                                    <span className={result.syntaxOk ? "text-emerald-700" : "text-rose-600"}>
                                      {result.syntaxOk ? "valid" : result.syntaxReasons.join(" · ")}
                                    </span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">MX hosts</span>
                                    <span className="mono break-all text-slate-600">{result.mxHosts.length ? result.mxHosts.join(", ") : "—"}</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">SPF</span>
                                    <span className="break-words text-slate-600">{result.spfDetail || "—"}</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">DMARC</span>
                                    <span className="break-words text-slate-600">{result.dmarcDetail || "—"}</span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">SMTP</span>
                                    <span className="break-words text-slate-300">
                                      {result.smtpStatus ?? "—"}
                                      {result.smtpCode ? ` · ${result.smtpCode}` : ""}
                                      {result.smtpHost ? ` · ${result.smtpHost}` : ""}
                                      {result.smtpLatencyMs ? ` · ${result.smtpLatencyMs} ms` : ""}
                                      {result.smtpDetail ? ` — ${result.smtpDetail}` : ""}
                                    </span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">Provider</span>
                                    <span className="break-words text-slate-600">
                                      {result.providerStatus ?? "—"}
                                      {result.providerKey ? ` · key ${result.providerKey}` : ""}
                                    </span>
                                  </div>
                                  <div className="flex gap-2">
                                    <span className="w-24 shrink-0 text-slate-500">Notes</span>
                                    <span className="break-words text-slate-500">{result.notes.length ? result.notes.join(" · ") : "—"}</span>
                                  </div>
                                  {result.suggestion && (
                                    <div className="flex gap-2">
                                      <span className="w-24 shrink-0 text-slate-500">Suggestion</span>
                                      <span className="text-amber-700">{result.suggestion}</span>
                                    </div>
                                  )}
                                </div>
                                <div className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                                  <div className="mb-1 flex items-center justify-between text-[10px] uppercase tracking-widest text-slate-500">
                                    <span>Raw provider response</span>
                                    <span className="mono">row #{result.rowIndex + 1}</span>
                                  </div>
                                  <pre className="mono max-h-48 overflow-auto whitespace-pre-wrap break-all text-[10.5px] leading-relaxed text-slate-500">
                                    {result.apiRaw ? JSON.stringify(result.apiRaw, null, 2) : "Only available in provider mode."}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-[11px] text-slate-500">
              <span>
                Showing {rows.length} of {filtered.length} filtered ({results.length} total)
              </span>
              {visible < filtered.length && (
                <button type="button" className={cn(BTN_SECONDARY, "px-2.5 py-1 text-[11px]")} onClick={() => setVisible((value) => value + 200)}>
                  Show 200 more
                </button>
              )}
            </div>
          </>
        )}
      </Card>

      <Card>
        <StepHeader
          title="Recent runs"
          subtitle="Every verification is stored in Postgres — reopen it to filter or export again."
          right={<Badge tone="neutral">{history.length}</Badge>}
        />
        {history.length === 0 ? (
          <p className="px-4 py-6 text-xs text-slate-500">No saved runs yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {history.map((entry) => {
              const tone = statusTone(entry.status);
              return (
                <li key={entry.id} className={cn("flex flex-wrap items-center gap-2 px-4 py-2.5", job?.id === entry.id && "bg-emerald-50/70")}>
                  <Dot tone={tone} />
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onOpenJob(entry.id)}>
                    <div className="truncate text-xs font-medium text-slate-700 hover:text-slate-900">{entry.label}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500">
                      <span className="uppercase tracking-wide">{entry.mode === "api" ? entry.provider ?? "api" : entry.mode === "smtp" ? "PORT 25" : "DNS"}</span>
                      <span className="text-slate-700">·</span>
                      <span className="mono">
                        {entry.processed}/{entry.total}
                      </span>
                      <span className="text-slate-700">·</span>
                      <span>{new Date(entry.createdAt).toLocaleString()}</span>
                      {Object.entries(entry.counts).slice(0, 3).map(([bucket, value]) => (
                        <Badge key={bucket} tone={bucket === "deliverable" ? "ok" : bucket === "invalid" ? "bad" : "neutral"}>
                          {BUCKET_LABEL[bucket as Category] ?? bucket} {value}
                        </Badge>
                      ))}
                    </div>
                  </button>
                  <button type="button" className={cn(BTN_GHOST, "border border-slate-200")} onClick={() => onOpenJob(entry.id)}>
                    Open
                  </button>
                  <button
                    type="button"
                    aria-label="Delete run"
                    className={cn(BTN_GHOST, "text-slate-500 hover:text-rose-600")}
                    onClick={() => onDeleteJob(entry.id)}
                  >
                    <Icon name="trash" className="size-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
