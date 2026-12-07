"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import DeliveryPanel from "@/components/delivery-panel";
import ResultsPanel, { type Notice } from "@/components/results-panel";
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
import { parseEmails } from "@/lib/email";
import { filterResults } from "@/lib/filters";
import { PROVIDERS, providerMeta, type ProviderId } from "@/lib/provider-meta";
import type {
  DeliveryRecord,
  DiagnosticResult,
  EmailResult,
  JobDetail,
  JobSummary,
  KeyHealthEntry,
  KeyRecord,
  Mode,
  PresetRecord,
  ProviderConfig,
  SmtpConfig,
  StepResponse,
  TelegramChatRecord,
  TelegramSettings,
} from "@/lib/types";

const SAMPLE_LIST = `ada.lovelace@gmail.com
grace.hopper@outlook.com
hello@stripe.com
info@openai.com
lucas.gray@gmial.com
noreply@github.com
sarah.connor@mailinator.com
dev.team@vercel.com
billing@figma.com
jane.doe@yopmail.com
support@notarealdomainxyz.io
maria@company.org
jose.silva@hotmail.con
newsletter@substack.com
test@example.com
team@linear.app`;

const STATUS_TONE: Record<KeyRecord["status"], Tone> = {
  valid: "ok",
  invalid: "bad",
  error: "warn",
  unchecked: "neutral",
};

interface Props {
  initialKeys: KeyRecord[];
  initialPresets: PresetRecord[];
  initialJobs: JobSummary[];
}

export default function CheckerApp({ initialKeys, initialPresets, initialJobs }: Props) {
  const [mode, setMode] = useState<Mode>("dns");
  const [provider, setProvider] = useState<ProviderId>(PROVIDERS[0].id);
  const [keys, setKeys] = useState<KeyRecord[]>(initialKeys);
  const [selectedKeyIds, setSelectedKeyIds] = useState<string[]>(
    initialKeys.filter((key) => key.provider === PROVIDERS[0].id && key.status !== "invalid").map((key) => key.id),
  );
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [hasHeader, setHasHeader] = useState(false);
  const [results, setResults] = useState<EmailResult[]>([]);
  const [job, setJob] = useState<JobSummary | null>(null);
  const [history, setHistory] = useState<JobSummary[]>(initialJobs);
  const [presets, setPresets] = useState<PresetRecord[]>(initialPresets);
  const [filters, setFilters] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [running, setRunning] = useState(false);
  const [loadingJob, setLoadingJob] = useState(false);
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const [keyHealth, setKeyHealth] = useState<KeyHealthEntry[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [keyMessage, setKeyMessage] = useState<Notice | null>(null);
  const [busyKeys, setBusyKeys] = useState(false);
  const [busyPresets, setBusyPresets] = useState(false);
  const [telegram, setTelegram] = useState<TelegramSettings | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryRecord[]>([]);
  const [telegramChats, setTelegramChats] = useState<TelegramChatRecord[]>([]);
  const [telegramMessage, setTelegramMessage] = useState<Notice | null>(null);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [sendingDelivery, setSendingDelivery] = useState(false);
  const [autoSend, setAutoSend] = useState(false);
  const [smtp, setSmtp] = useState<SmtpConfig>({
    port: 25,
    helo: "mail-checker.local",
    mailFrom: "",
    connectTimeoutMs: 10000,
    commandTimeoutMs: 20000,
    batchSize: 100,
    batchDelayMs: 180000,
    perDomainDelayMs: 1500,
    perDomainLimit: 25,
    catchAllProbe: true,
    escalateOnBlocks: true,
  });
  const [probe, setProbe] = useState<{
    ok: boolean;
    host: string;
    port: number;
    latencyMs: number;
    message: string;
    status: string;
    guidance: string[];
    serverHost: string;
    checkedAt: string;
    publicIp: string | null;
    ptr: string | null;
    blocklist: { listed: boolean | null; detail: string; zone: string } | null;
    ptrMatchesHelo: boolean | null;
  } | null>(null);
  const [probing, setProbing] = useState(false);
  const [runAnyway, setRunAnyway] = useState(false);
  const [coolDownUntil, setCoolDownUntil] = useState<number>(0);
  const [now, setNow] = useState(() => Date.now());

  const [newKeyLabel, setNewKeyLabel] = useState("");
  const [newKeySecret, setNewKeySecret] = useState("");
  const [revealKey, setRevealKey] = useState(false);

  const [baseUrl, setBaseUrl] = useState("");
  const [verifyUrl, setVerifyUrl] = useState("");
  const [validateUrl, setValidateUrl] = useState("");

  const [testEmail, setTestEmail] = useState("test@example.com");
  const [testKeyId, setTestKeyId] = useState("");
  const [testKeySecret, setTestKeySecret] = useState("");
  const [testing, setTesting] = useState(false);
  const [diag, setDiag] = useState<DiagnosticResult | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);

  const bootedRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const meta = providerMeta(provider);
  const providerKeys = useMemo(() => keys.filter((key) => key.provider === provider), [keys, provider]);
  const parsedEmails = useMemo(() => {
    const source = hasHeader ? text.split(/\r?\n/).slice(1).join("\n") : text;
    return parseEmails(source);
  }, [text, hasHeader]);
  const parsedCount = parsedEmails.length;

  const config: ProviderConfig = useMemo(() => {
    const value: ProviderConfig = {};
    if (mode === "smtp") value.smtp = smtp;
    if (provider === "bouncezero" && baseUrl.trim()) value.baseUrl = baseUrl.trim();
    if (provider === "custom") {
      if (verifyUrl.trim()) value.verifyUrl = verifyUrl.trim();
      if (validateUrl.trim()) value.validateUrl = validateUrl.trim();
    }
    return value;
  }, [provider, baseUrl, verifyUrl, validateUrl, mode, smtp]);

  const refreshDeliveries = useCallback(async () => {
    try {
      const res = await fetch("/api/integrations", { cache: "no-store" });
      const data = (await res.json()) as { telegram?: TelegramSettings; deliveries?: DeliveryRecord[] };
      if (data.telegram) setTelegram(data.telegram);
      if (data.deliveries) setDeliveries(data.deliveries);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    void refreshDeliveries();
    try {
      setAutoSend(window.localStorage.getItem("elc:autoSend") === "1");
    } catch {
      /* ignore */
    }
  }, [refreshDeliveries]);

  const toggleAutoSend = (value: boolean) => {
    setAutoSend(value);
    try {
      window.localStorage.setItem("elc:autoSend", value ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const saveTelegram = async (token: string, chatId: string): Promise<boolean> => {
    setTelegramBusy(true);
    setTelegramMessage({ tone: "info", message: "Verifying the bot with Telegram…" });
    try {
      const res = await fetch("/api/integrations/telegram", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "save",
          token: token.trim() || undefined,
          chatId: chatId.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        telegram?: TelegramSettings;
        message?: string;
        error?: string;
        detail?: string;
      };
      if (!res.ok) {
        setTelegramMessage({ tone: "bad", message: [data.error, data.detail].filter(Boolean).join(" ") });
        return false;
      }
      if (data.telegram) setTelegram(data.telegram);
      setTelegramMessage({ tone: "ok", message: data.message ?? "Telegram channel saved." });
      await refreshDeliveries();
      return true;
    } catch (error) {
      setTelegramMessage({ tone: "bad", message: (error as Error).message });
      return false;
    } finally {
      setTelegramBusy(false);
    }
  };

  const discoverTelegram = async () => {
    setTelegramBusy(true);
    try {
      const res = await fetch("/api/integrations/telegram", { method: "PUT" });
      const data = (await res.json()) as {
        chats?: TelegramChatRecord[];
        message?: string;
        detail?: string;
        error?: string;
      };
      if (!res.ok) {
        setTelegramChats([]);
        setTelegramMessage({ tone: "warn", message: [data.error ?? data.message, data.detail].filter(Boolean).join(" ") });
        return;
      }
      setTelegramChats(data.chats ?? []);
      setTelegramMessage({ tone: "ok", message: data.message ?? "Chats found." });
    } catch (error) {
      setTelegramMessage({ tone: "bad", message: (error as Error).message });
    } finally {
      setTelegramBusy(false);
    }
  };

  const testTelegram = async () => {
    if (!telegram?.chatId) {
      setTelegramMessage({ tone: "warn", message: "Save a chat id first (use Find chat IDs)." });
      return;
    }
    setTelegramBusy(true);
    try {
      const res = await fetch("/api/integrations/telegram", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save", chatId: telegram.chatId }),
      });
      const data = (await res.json()) as { message?: string; error?: string; detail?: string; telegram?: TelegramSettings };
      if (!res.ok) {
        setTelegramMessage({ tone: "bad", message: [data.error, data.detail].filter(Boolean).join(" ") });
        return;
      }
      if (data.telegram) setTelegram(data.telegram);
      setTelegramMessage({ tone: "ok", message: data.message ?? "Test message sent." });
    } catch (error) {
      setTelegramMessage({ tone: "bad", message: (error as Error).message });
    } finally {
      setTelegramBusy(false);
    }
  };

  const clearTelegram = async () => {
    setTelegramBusy(true);
    try {
      const res = await fetch("/api/integrations/telegram", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "clear" }),
      });
      if (!res.ok) throw new Error("Could not clear Telegram settings.");
      setTelegram(null);
      setTelegramChats([]);
      setDeliveries([]);
      setTelegramMessage({ tone: "info", message: "Telegram disconnected." });
    } catch (error) {
      setTelegramMessage({ tone: "bad", message: (error as Error).message });
    } finally {
      setTelegramBusy(false);
    }
  };

  const sendToTelegram = async (scope: "filtered" | "all", format: "csv" | "emails" = "csv", jobIdOverride?: string) => {
    const jobId = jobIdOverride ?? job?.id;
    if (!jobId) {
      setNotice({ tone: "warn", message: "Run a check first so there is something to send." });
      return;
    }
    setSendingDelivery(true);
    try {
      const res = await fetch(`/api/jobs/${jobId}/send`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel: "telegram", scope, filters, query, format }),
      });
      const data = (await res.json()) as {
        message?: string;
        rows?: number;
        delivery?: DeliveryRecord;
        error?: string;
        detail?: string;
      };
      if (!res.ok) throw new Error([data.error, data.detail].filter(Boolean).join(" "));
      setNotice({ tone: "ok", message: `${data.message ?? "Sent"} · ${data.rows ?? 0} address(es) delivered to Telegram.` });
      if (data.delivery) setDeliveries((current) => [data.delivery as DeliveryRecord, ...current].slice(0, 10));
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    } finally {
      setSendingDelivery(false);
    }
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const probePort = async (port = smtp.port) => {
    setProbing(true);
    setProbe(null);
    try {
      const res = await fetch("/api/smtp/probe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ port }),
      });
      const data = (await res.json()) as {
        probe?: {
          ok: boolean;
          host: string;
          port: number;
          latencyMs: number;
          message: string;
          status: string;
          guidance: string[];
          serverHost: string;
          checkedAt: string;
          publicIp: string | null;
          ptr: string | null;
          blocklist: { listed: boolean | null; detail: string; zone: string } | null;
          ptrMatchesHelo: boolean | null;
        };
        error?: string;
      };
      if (!res.ok || !data.probe) throw new Error(data.error ?? "Probe failed.");
      setProbe(data.probe);
      if (data.probe.ok) setRunAnyway(false);
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    } finally {
      setProbing(false);
    }
  };

  const refreshJobs = useCallback(async () => {
    try {
      const res = await fetch("/api/jobs?limit=8", { cache: "no-store" });
      const data = (await res.json()) as { jobs?: JobSummary[] };
      if (data.jobs) setHistory(data.jobs);
    } catch {
      /* non-fatal */
    }
  }, []);

  const loadJob = useCallback(async (id: string, announce = true) => {
    setLoadingJob(true);
    try {
      const res = await fetch(`/api/jobs/${id}`, { cache: "no-store" });
      const data = (await res.json()) as { job?: JobDetail; error?: string };
      if (!res.ok || !data.job) throw new Error(data.error ?? "Could not load that run.");
      const detail = data.job;
      setJob(detail);
      setResults(detail.items);
      setMode(detail.mode);
      setFilters([]);
      setQuery("");
      setProgress({ processed: detail.processed, total: detail.total });
      setKeyHealth(detail.keyHealth ?? []);
      if (detail.provider) {
        setProvider(detail.provider as ProviderId);
        setSelectedKeyIds(detail.keyIds ?? []);
      }
      if (announce) {
        setNotice({
          tone: "info",
          message: `Loaded “${detail.label}” — ${detail.items.length} saved row${detail.items.length === 1 ? "" : "s"}.`,
        });
      }
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    } finally {
      setLoadingJob(false);
    }
  }, []);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const latest = initialJobs[0];
    if (latest) void loadJob(latest.id, false);
  }, [initialJobs, loadJob]);

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setFilters([]);
    setNotice(null);
    if (job && job.mode !== next) {
      setJob(null);
      setResults([]);
      setProgress({ processed: 0, total: 0 });
      setKeyHealth([]);
    }
  };

  const switchProvider = (next: ProviderId) => {
    setProvider(next);
    const usable = keys.filter((key) => key.provider === next && key.status !== "invalid");
    setSelectedKeyIds(usable.map((key) => key.id));
    setTestKeyId(usable[0]?.id ?? "");
    setKeyMessage(null);
  };

  const toggleKeySelection = (id: string) => {
    setSelectedKeyIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const addKey = async (event: FormEvent) => {
    event.preventDefault();
    if (!newKeySecret.trim()) {
      setKeyMessage({ tone: "warn", message: "Paste an API key first." });
      return;
    }
    setBusyKeys(true);
    setKeyMessage({ tone: "info", message: `Saving and validating against ${meta.name}…` });
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, label: newKeyLabel.trim(), secret: newKeySecret.trim(), config }),
      });
      const data = (await res.json()) as { key?: KeyRecord; message?: string; error?: string };
      if (!res.ok || !data.key) throw new Error(data.error ?? "Could not save the key.");
      setKeys((current) => [data.key as KeyRecord, ...current]);
      setNewKeyLabel("");
      setNewKeySecret("");
      setTestKeyId(data.key.id);
      if (data.key.status !== "invalid") {
        setSelectedKeyIds((current) => [...current, data.key!.id]);
      }
      setKeyMessage({
        tone: data.key.status === "valid" ? "ok" : data.key.status === "invalid" ? "bad" : "warn",
        message: `Key ${data.key.status}: ${data.key.statusMessage ?? data.message ?? "no message"}`,
      });
    } catch (error) {
      setKeyMessage({ tone: "bad", message: (error as Error).message });
    } finally {
      setBusyKeys(false);
    }
  };

  const validateKeys = async (ids: string[]) => {
    if (ids.length === 0) {
      setKeyMessage({ tone: "warn", message: "Select at least one saved key." });
      return;
    }
    setBusyKeys(true);
    setKeyMessage({ tone: "info", message: `Validating ${ids.length} key${ids.length === 1 ? "" : "s"}…` });
    try {
      const res = await fetch("/api/keys/validate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids, config }),
      });
      const data = (await res.json()) as { keys?: KeyRecord[]; error?: string };
      if (!res.ok || !data.keys) throw new Error(data.error ?? "Validation failed.");
      setKeys((current) => current.map((key) => data.keys?.find((item) => item.id === key.id) ?? key));
      const valid = data.keys.filter((key) => key.status === "valid").length;
      setKeyMessage({
        tone: valid === data.keys.length ? "ok" : valid > 0 ? "warn" : "bad",
        message: `${valid}/${data.keys.length} key${data.keys.length === 1 ? "" : "s"} valid. ${data.keys
          .filter((key) => key.status !== "valid")
          .map((key) => `${key.label}: ${key.statusMessage ?? key.status}`)
          .join(" · ")}`,
      });
    } catch (error) {
      setKeyMessage({ tone: "bad", message: (error as Error).message });
    } finally {
      setBusyKeys(false);
    }
  };

  const removeKey = async (id: string) => {
    try {
      const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the key.");
      setKeys((current) => current.filter((key) => key.id !== id));
      setSelectedKeyIds((current) => current.filter((item) => item !== id));
      setKeyMessage({ tone: "info", message: "Key removed." });
    } catch (error) {
      setKeyMessage({ tone: "bad", message: (error as Error).message });
    }
  };

  const testConnection = async () => {
    setTesting(true);
    setDiag(null);
    setDiagOpen(true);
    try {
      const res = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider,
          email: testEmail.trim(),
          keyId: testKeySecret.trim() ? undefined : testKeyId || providerKeys[0]?.id,
          key: testKeySecret.trim() || undefined,
          config,
        }),
      });
      const data = (await res.json()) as { result?: DiagnosticResult; error?: string };
      if (!res.ok || !data.result) throw new Error(data.error ?? "Test request failed.");
      setDiag(data.result);
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const runChecks = async () => {
    if (running) return;
    const emails = parsedEmails;
    if (emails.length === 0) {
      setNotice({ tone: "warn", message: "Paste at least one address (or upload a file) before running." });
      return;
    }
    if (mode === "api" && selectedKeyIds.length === 0) {
      setNotice({ tone: "warn", message: "Select at least one saved API key for this provider." });
      return;
    }
    if (mode === "smtp" && !smtpFromValid) {
      setNotice({ tone: "warn", message: "Enter a real MAIL FROM address on a domain you own before probing port 25." });
      return;
    }

    setRunning(true);
    setNotice(null);
    setResults([]);
    setFilters([]);
    setQuery("");
    setKeyHealth([]);
    setProgress({ processed: 0, total: emails.length });
    setJob(null);

    try {
      const createRes = await fetch("/api/jobs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, provider, keyIds: selectedKeyIds, config, text }),
      });
      const created = (await createRes.json()) as { job?: JobSummary; truncated?: boolean; error?: string };
      if (!createRes.ok || !created.job) throw new Error(created.error ?? "Could not create the run.");
      const activeJob = created.job;
      setJob(activeJob);
      setProgress({ processed: 0, total: activeJob.total });
      if (created.truncated) {
        setNotice({ tone: "warn", message: `List truncated to the first ${activeJob.total} addresses for this mode.` });
      }

      const collected: EmailResult[] = [];
      for (let guard = 0; guard < 1000; guard += 1) {
        const stepRes = await fetch(`/api/jobs/${activeJob.id}/step`, { method: "POST" });
        const step = (await stepRes.json()) as StepResponse & { error?: string };
        if (!stepRes.ok) throw new Error(step.error ?? "A verification batch failed.");
        if (step.items?.length) {
          collected.push(...step.items);
          setResults([...collected]);
        }
        setProgress({ processed: step.processed, total: step.total });
        setKeyHealth(step.keyHealth ?? []);
        if (step.nextDelayMs && step.nextDelayMs > 0 && !step.done) {
          setCoolDownUntil(Date.now() + step.nextDelayMs);
          setNotice({
            tone: "info",
            message: `Cooling down for ${Math.round(step.nextDelayMs / 1000)}s to keep your IP off blocklists (Spamhaus/ISP throttling).`,
          });
          await new Promise<void>((resolve) => setTimeout(resolve, step.nextDelayMs));
          setCoolDownUntil(0);
        }
        setJob((current) =>
          current
            ? { ...current, processed: step.processed, total: step.total, status: step.status }
            : current,
        );
        if (step.error) {
          setNotice({ tone: "bad", message: step.error });
          break;
        }
        if (step.done) break;
      }

      await refreshJobs();
      if (autoSend && telegram?.configured && telegram.chatId) {
        await sendToTelegram("all", "csv", activeJob.id);
      }
      const apiErrors = collected.filter((item) => item.providerCategory === "error").length;
      setNotice(
        apiErrors > 0
          ? {
              tone: "warn",
              message: `Run finished with ${apiErrors} provider error${apiErrors === 1 ? "" : "s"}. Open the diagnostics panel to inspect the raw response.`,
            }
          : { tone: "ok", message: `Run complete — ${collected.length} address${collected.length === 1 ? "" : "es"} checked.` },
      );
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
      setJob((current) => (current ? { ...current, status: "failed", error: (error as Error).message } : current));
      await refreshJobs();
    } finally {
      setRunning(false);
    }
  };

  const clearResults = () => {
    if (running) return;
    setResults([]);
    setJob(null);
    setProgress({ processed: 0, total: 0 });
    setKeyHealth([]);
    setFilters([]);
    setQuery("");
    setNotice(null);
  };

  const savePreset = async (name: string) => {
    setBusyPresets(true);
    try {
      const res = await fetch("/api/presets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, mode, filters }),
      });
      const data = (await res.json()) as { preset?: PresetRecord; error?: string };
      if (!res.ok || !data.preset) throw new Error(data.error ?? "Could not save the preset.");
      setPresets((current) => [data.preset as PresetRecord, ...current]);
      setNotice({ tone: "ok", message: `Saved filter preset “${data.preset.name}”.` });
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    } finally {
      setBusyPresets(false);
    }
  };

  const deletePreset = async (id: string) => {
    try {
      const res = await fetch(`/api/presets/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the preset.");
      setPresets((current) => current.filter((preset) => preset.id !== id));
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    }
  };

  const deleteJob = async (id: string) => {
    try {
      const res = await fetch(`/api/jobs/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete that run.");
      setHistory((current) => current.filter((entry) => entry.id !== id));
      if (job?.id === id) clearResults();
    } catch (error) {
      setNotice({ tone: "bad", message: (error as Error).message });
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setText(content);
    setFileName(file.name);
    setNotice({ tone: "info", message: `Loaded ${file.name} (${Math.max(1, Math.round(file.size / 1024))} KB).` });
  };

  const loadSample = () => {
    setText(SAMPLE_LIST);
    setFileName(null);
    setNotice({ tone: "info", message: "Sample list loaded — run the checks to see the pipeline." });
  };

  const diagAttempts = useMemo(() => {
    const response = diag?.response as { attempts?: Array<{ status: number; url: string; body: unknown }> } | undefined;
    return response?.attempts ?? [];
  }, [diag]);

  const filteredCount = useMemo(() => filterResults(results, mode, filters, query).length, [results, mode, filters, query]);
  const activeKeyCount = selectedKeyIds.length;
  const smtpFromValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(smtp.mailFrom.trim()) && !/example\.com$/i.test(smtp.mailFrom.trim());
  const smtpGate = mode === "smtp" ? probe?.ok === true || runAnyway : true;
  const runDisabled =
    running ||
    parsedCount === 0 ||
    (mode === "api" && (activeKeyCount === 0 || (provider === "custom" && !verifyUrl.trim()))) ||
    (mode === "smtp" && (!smtpFromValid || !smtpGate));

  return (
    <div className="relative z-10 min-h-screen">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-sky-500 text-white shadow-lg shadow-emerald-500/25">
              <Icon name="mail" className="size-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-slate-900">Mail Checker</span>
                <Badge tone="violet">v2</Badge>
              </div>
              <p className="text-[11px] text-slate-500">MX · SPF · DMARC + provider verification</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="ok">
              <Dot tone="ok" pulse /> Server-side proxy
            </Badge>
            <Badge tone="info">
              <Icon name="key" className="size-3" />
              {keys.length} saved key{keys.length === 1 ? "" : "s"}
            </Badge>
            <Badge tone="neutral">
              <Icon name="history" className="size-3" />
              {history.length} run{history.length === 1 ? "" : "s"}
            </Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 pb-16 pt-6 sm:px-6">
        <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-600">Deliverability toolkit</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 sm:text-[30px]">
              Clean lists, without the guessing.
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">
              Local DNS intelligence plus mailbox-level provider checks. Requests run through this server, so browser
              CORS blocks and exposed API keys are gone — and every key in a provider pool is rotated automatically.
            </p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {[
              "Export filtered or full CSV",
              "Free Telegram delivery ($0)",
              "Multi-key rotation with failover",
              "MX · SPF · DMARC intelligence",
            ].map((item) => (
              <Badge key={item} tone="neutral">
                <Icon name="check" className="size-3 text-emerald-600" />
                {item}
              </Badge>
            ))}
          </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              { label: "Providers", value: PROVIDERS.length },
              { label: "DNS records", value: "MX/SPF/DMARC" },
              { label: "Saved runs", value: history.length },
            ].map((item) => (
              <div key={item.label} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                <div className="text-[10px] uppercase tracking-widest text-slate-500">{item.label}</div>
                <div className="mt-0.5 text-sm font-semibold text-slate-800">{item.value}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card>
              <StepHeader
                step={1}
                title="Verification mode"
                subtitle="DNS is free and instant. Provider APIs and port 25 add mailbox-level checks."
                right={
                mode === "api" ? <Badge tone="violet">API</Badge> : mode === "smtp" ? <Badge tone="warn">Port 25</Badge> : <Badge tone="ok">DNS</Badge>
              }
              />
              <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => switchMode("dns")}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    mode === "dns"
                      ? "border-emerald-400 bg-emerald-50 shadow-[0_0_0_1px_rgba(16,185,129,0.25)_inset]"
                      : "border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <Icon name="globe" className={cn("size-4", mode === "dns" ? "text-emerald-700" : "text-slate-500")} />
                    {mode === "dns" && <Icon name="check" className="size-3.5 text-emerald-700" />}
                  </div>
                  <div className="mt-2 text-[13px] font-semibold text-slate-900">DNS intelligence</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-500">MX, A, SPF, DMARC, hygiene signals</p>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("api")}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    mode === "api"
                      ? "border-emerald-400 bg-emerald-50 shadow-[0_0_0_1px_rgba(16,185,129,0.25)_inset]"
                      : "border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <Icon name="server" className={cn("size-4", mode === "api" ? "text-emerald-700" : "text-slate-500")} />
                    {mode === "api" && <Icon name="check" className="size-3.5 text-emerald-700" />}
                  </div>
                  <div className="mt-2 text-[13px] font-semibold text-slate-900">Provider API</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-500">BounceZero, QEV, ZeroBounce +6</p>
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("smtp")}
                  className={cn(
                    "rounded-xl border p-2.5 text-left transition",
                    mode === "smtp"
                      ? "border-amber-400 bg-amber-50 shadow-[0_0_0_1px_rgba(245,158,11,0.25)_inset]"
                      : "border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <Icon name="mail" className={cn("size-4", mode === "smtp" ? "text-amber-600" : "text-slate-500")} />
                    {mode === "smtp" && <Icon name="check" className="size-3.5 text-amber-600" />}
                  </div>
                  <div className="mt-2 text-[13px] font-semibold text-slate-900">Port 25 (SMTP)</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-500">Direct RCPT probes with throttling</p>
                </button>
              </div>
              <div className="mx-3 mb-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
                {mode === "smtp" ? (
                  <span>
                    The server opens <b>real SMTP sessions on port 25</b> to each domain&apos;s MX, runs EHLO → MAIL FROM →
                    RCPT TO and reads the reply code. Probes are serialised and paced; a long cool-down runs after every{" "}
                    {smtp.batchSize} addresses to avoid Spamhaus/ISP blocklisting. Port 25 is blocked on most home ISPs
                    and serverless hosts — a VPS with port 25 open is required.
                  </span>
                ) : mode === "dns" ? (
                  <span>
                    Domains are resolved over DNS-over-HTTPS on the server (Cloudflare, then Google as fallback). No SMTP
                    port-25 probing is performed, so results are deliverability <em>signals</em>, not mailbox proof.
                  </span>
                ) : (
                  <span>
                    Requests are proxied from this server to {meta.name}. Nothing is sent from the browser, API keys stay
                    in Postgres and are never returned in API responses.
                  </span>
                )}
              </div>
            </Card>

            {mode === "smtp" && (
              <Card>
                <StepHeader
                  step={2}
                  title="Port 25 readiness"
                  subtitle="The server tests outbound SMTP before any mailbox is probed."
                  right={
                    probe ? (
                      <Badge tone={probe.ok ? "ok" : "bad"}>
                        <Dot tone={probe.ok ? "ok" : "bad"} />
                        {probe.ok ? "Port open" : "Blocked"}
                      </Badge>
                    ) : (
                      <Badge tone="neutral">Not tested</Badge>
                    )
                  }
                />
                <div className="space-y-2.5 p-3">
                  <div className="grid grid-cols-[1fr_90px] gap-2">
                    <button
                      type="button"
                      className={cn(BTN_PRIMARY, "py-1.5 text-xs")}
                      onClick={() => void probePort()}
                      disabled={probing || running}
                    >
                      {probing ? <Spinner className="size-3.5" /> : <Icon name="flask" className="size-3.5" />}
                      {probe ? "Test port 25 again" : "Test port 25 on this server"}
                    </button>
                    <input
                      value={smtp.port}
                      onChange={(event) => setSmtp((current) => ({ ...current, port: Number(event.target.value) || 25 }))}
                      type="number"
                      min={1}
                      max={65535}
                      className={cn(INPUT, "mono py-1.5 text-center text-xs")}
                      aria-label="SMTP port"
                      disabled={running}
                    />
                  </div>

                  {probe && (
                    <div
                      className={cn(
                        "animate-rise space-y-1.5 rounded-lg border p-2.5 text-[11px] leading-relaxed",
                        probe.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-rose-200 bg-rose-50 text-rose-800",
                      )}
                    >
                      <p className="flex items-start gap-1.5 font-medium">
                        <Icon name={probe.ok ? "check" : "alert"} className="mt-0.5 size-3.5 shrink-0" />
                        {probe.message}
                      </p>
                      <p className="mono text-[10px] opacity-80">
                        server {probe.serverHost} → {probe.host}:{probe.port} · {probe.latencyMs} ms ·{" "}
                        {new Date(probe.checkedAt).toLocaleTimeString()}
                      </p>
                      {(probe.publicIp || probe.blocklist) && (
                        <div className="grid gap-1 rounded-md border border-current/20 bg-white/60 px-2 py-1.5 text-[10.5px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold uppercase tracking-wide opacity-70">Egress IP</span>
                            <span className="mono">{probe.publicIp ?? "unknown"}</span>
                            {probe.blocklist && (
                              <Badge tone={probe.blocklist.listed === true ? "bad" : probe.blocklist.listed === false ? "ok" : "neutral"}>
                                {probe.blocklist.listed === true
                                  ? "Spamhaus listed"
                                  : probe.blocklist.listed === false
                                    ? "Not on Spamhaus"
                                    : "Blocklist unknown"}
                              </Badge>
                            )}
                            {probe.ptrMatchesHelo === false && <Badge tone="warn">rDNS ≠ HELO</Badge>}
                          </div>
                          <div className="flex flex-wrap gap-x-2 opacity-80">
                            <span>
                              rDNS: <span className="mono">{probe.ptr ?? "none"}</span>
                            </span>
                            {probe.blocklist?.detail && <span>· {probe.blocklist.detail}</span>}
                          </div>
                        </div>
                      )}
                      {probe.guidance.length > 0 && (
                        <ul className="space-y-1 pt-0.5">
                          {probe.guidance.map((tip) => (
                            <li key={tip} className="flex gap-1.5">
                              <span className="mt-1 size-1 shrink-0 rounded-full bg-current opacity-60" />
                              <span>{tip}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {!probe.ok && (
                        <label className="flex items-start gap-1.5 border-t border-current/20 pt-1.5 text-[10.5px]">
                          <input
                            type="checkbox"
                            checked={runAnyway}
                            onChange={(event) => setRunAnyway(event.target.checked)}
                            className="mt-0.5 size-3 accent-rose-600"
                          />
                          Run anyway — results will mostly be “port 25 blocked”.
                        </label>
                      )}
                    </div>
                  )}

                  {probe && !probe.ok && (
                    <p className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[10.5px] leading-relaxed text-slate-500">
                      Most ISPs and cloud platforms block outbound port 25 (Vercel, Netlify, Render, Railway, Fly, AWS,
                      GCP, Azure, DigitalOcean). Port 25 probing needs a VPS where it is open — see the hosting guide in
                      <span className="mono"> README.md</span>.
                    </p>
                  )}
                  <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                    <label className="grid gap-1">
                      <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                        MAIL FROM (must be a real domain you own)
                      </span>
                      <input
                        value={smtp.mailFrom}
                        onChange={(event) => setSmtp((current) => ({ ...current, mailFrom: event.target.value }))}
                        placeholder="verify@yourdomain.com"
                        className={cn(INPUT, "mono py-1.5 text-[11.5px]")}
                        disabled={running}
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">HELO name</span>
                        <input
                          value={smtp.helo}
                          onChange={(event) => setSmtp((current) => ({ ...current, helo: event.target.value }))}
                          className={cn(INPUT, "mono py-1.5 text-[11.5px]")}
                          disabled={running}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Max per domain / run</span>
                        <input
                          value={smtp.perDomainLimit}
                          onChange={(event) => setSmtp((current) => ({ ...current, perDomainLimit: Number(event.target.value) || 25 }))}
                          type="number"
                          min={3}
                          max={200}
                          className={cn(INPUT, "py-1.5 text-center text-[11.5px]")}
                          disabled={running}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5">
                    <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-amber-700">
                      <Icon name="shield" className="size-3" /> Throttle (anti-blocklist)
                    </p>
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      <label className="grid gap-1">
                        <span className="text-[10px] text-amber-800/80">Cool-down every (emails)</span>
                        <input
                          value={smtp.batchSize}
                          onChange={(event) => setSmtp((current) => ({ ...current, batchSize: Number(event.target.value) || 100 }))}
                          type="number"
                          min={20}
                          max={500}
                          step={10}
                          className={cn(INPUT, "py-1.5 text-center text-[11.5px]")}
                          disabled={running}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[10px] text-amber-800/80">Cool-down length (minutes)</span>
                        <input
                          value={Math.round(smtp.batchDelayMs / 60000)}
                          onChange={(event) =>
                            setSmtp((current) => ({ ...current, batchDelayMs: Math.max(1, Number(event.target.value) || 3) * 60000 }))
                          }
                          type="number"
                          min={1}
                          max={15}
                          className={cn(INPUT, "py-1.5 text-center text-[11.5px]")}
                          disabled={running}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[10px] text-amber-800/80">Delay per address (seconds)</span>
                        <input
                          value={smtp.perDomainDelayMs / 1000}
                          onChange={(event) =>
                            setSmtp((current) => ({ ...current, perDomainDelayMs: Math.max(0.25, Number(event.target.value) || 1.5) * 1000 }))
                          }
                          type="number"
                          min={0.25}
                          max={15}
                          step={0.25}
                          className={cn(INPUT, "py-1.5 text-center text-[11.5px]")}
                          disabled={running}
                        />
                      </label>
                      <label className="grid gap-1">
                        <span className="text-[10px] text-amber-800/80">Catch-all probe</span>
                        <span className="flex h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={smtp.catchAllProbe}
                            onChange={(event) => setSmtp((current) => ({ ...current, catchAllProbe: event.target.checked }))}
                            className="size-3.5 accent-amber-600"
                            disabled={running}
                          />
                          Verify with random address
                        </span>
                      </label>
                    </div>
                    <p className="mt-1.5 text-[10px] leading-relaxed text-amber-800/90">
                      After every {smtp.batchSize} addresses the run pauses {Math.round(smtp.batchDelayMs / 60000)} min
                      (with ±10% jitter). If servers start refusing sessions the pause automatically grows up to 3×.
                      Keep concurrency at 1 and leave these values high — aggressive probing is what triggers Spamhaus
                      PBL/SBL listings.
                    </p>
                  </div>
                </div>
              </Card>
            )}

            {mode === "api" && (
              <Card>
                <StepHeader
                  step={2}
                  title="Provider & keys"
                  subtitle="Saved keys are validated once, then rotated across requests."
                  right={<Badge tone="ok"><Icon name="lock" className="size-3" /> server-side</Badge>}
                />
                <div className="space-y-3 p-3">
                  <div className="grid gap-1.5">
                    <label className="text-[11px] font-medium uppercase tracking-wide text-slate-500" htmlFor="provider">
                      Provider
                    </label>
                    <select
                      id="provider"
                      value={provider}
                      onChange={(event) => switchProvider(event.target.value as ProviderId)}
                      className={cn(INPUT, "appearance-none")}
                      disabled={running}
                    >
                      {PROVIDERS.map((item) => (
                        <option key={item.id} value={item.id} className="bg-white">
                          {item.name}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] leading-relaxed text-slate-500">{meta.blurb}</p>
                  </div>

                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
                        <Icon name="alert" className="size-3 text-amber-600/80" /> Proxy notes
                      </span>
                      {meta.docsUrl && (
                        <a
                          href={meta.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[10px] font-medium text-sky-700 hover:text-sky-800"
                        >
                          Docs ↗
                        </a>
                      )}
                    </div>
                    <ul className="mt-1.5 space-y-1">
                      {meta.notes.map((note) => (
                        <li key={note} className="flex gap-1.5 text-[11px] leading-relaxed text-slate-500">
                          <span className="mt-1 size-1 shrink-0 rounded-full bg-slate-400" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {(provider === "bouncezero" || provider === "custom") && (
                    <div className="space-y-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5">
                      <p className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">Endpoint override</p>
                      {provider === "bouncezero" && (
                        <input
                          value={baseUrl}
                          onChange={(event) => setBaseUrl(event.target.value)}
                          placeholder="https://api.bouncezero.io"
                          className={cn(INPUT, "mono text-[11px]")}
                        />
                      )}
                      {provider === "custom" && (
                        <>
                          <input
                            value={verifyUrl}
                            onChange={(event) => setVerifyUrl(event.target.value)}
                            placeholder="https://api.example.com/verify?email={email}&key={key}"
                            className={cn(INPUT, "mono text-[11px]")}
                          />
                          <input
                            value={validateUrl}
                            onChange={(event) => setValidateUrl(event.target.value)}
                            placeholder="Validate URL (optional) — /account?key={key}"
                            className={cn(INPUT, "mono text-[11px]")}
                          />
                        </>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        {meta.keyLabel} · {providerKeys.length} saved
                      </span>
                      <button
                        type="button"
                        className={cn(BTN_GHOST, "text-[11px]")}
                        onClick={() => validateKeys(selectedKeyIds.length > 0 ? selectedKeyIds : providerKeys.map((key) => key.id))}
                        disabled={busyKeys || providerKeys.length === 0}
                      >
                        {busyKeys ? <Spinner className="size-3" /> : <Icon name="refresh" className="size-3" />}
                        Validate
                      </button>
                    </div>

                    {providerKeys.length === 0 ? (
                      <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-3 py-3 text-[11px] leading-relaxed text-slate-500">
                        No {meta.name} keys yet. Add one below — it is validated immediately and only the mask is shown
                        here.
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {providerKeys.map((key) => {
                          const selected = selectedKeyIds.includes(key.id);
                          return (
                            <li
                              key={key.id}
                              className={cn(
                                "rounded-lg border px-2 py-1.5 transition",
                                selected ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50",
                              )}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={() => toggleKeySelection(key.id)}
                                  className="size-3.5 shrink-0 accent-emerald-500"
                                  aria-label={`Use ${key.label}`}
                                />
                                <Dot tone={STATUS_TONE[key.status]} />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-[12px] font-medium text-slate-700">{key.label}</span>
                                    <span className="mono text-[10.5px] text-slate-500">{key.masked}</span>
                                  </div>
                                  {key.statusMessage && (
                                    <p className="mt-0.5 line-clamp-1 text-[10.5px] text-slate-500" title={key.statusMessage}>
                                      {key.statusMessage}
                                    </p>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  aria-label="Revalidate key"
                                  className={cn(BTN_GHOST, "px-1 py-0.5")}
                                  onClick={() => validateKeys([key.id])}
                                  disabled={busyKeys}
                                >
                                  <Icon name="refresh" className="size-3" />
                                </button>
                                <button
                                  type="button"
                                  aria-label="Delete key"
                                  className={cn(BTN_GHOST, "px-1 py-0.5 text-slate-500 hover:text-rose-600")}
                                  onClick={() => removeKey(key.id)}
                                >
                                  <Icon name="trash" className="size-3" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    <form onSubmit={addKey} className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2">
                      <input
                        value={newKeyLabel}
                        onChange={(event) => setNewKeyLabel(event.target.value)}
                        placeholder={`Label (optional) — e.g. ${meta.name} key 2`}
                        className={cn(INPUT, "py-1.5 text-[12px]")}
                        disabled={busyKeys || running}
                      />
                      <div className="flex gap-1.5">
                        <input
                          value={newKeySecret}
                          onChange={(event) => setNewKeySecret(event.target.value)}
                          type={revealKey ? "text" : "password"}
                          autoComplete="off"
                          spellCheck={false}
                          placeholder={meta.keyLabel}
                          className={cn(INPUT, "mono flex-1 py-1.5 text-[12px]")}
                          disabled={busyKeys || running}
                        />
                        <button
                          type="button"
                          className={cn(BTN_GHOST, "border border-slate-200 px-2")}
                          onClick={() => setRevealKey((value) => !value)}
                          aria-label={revealKey ? "Hide key" : "Show key"}
                        >
                          {revealKey ? "Hide" : "Show"}
                        </button>
                        <button type="submit" className={cn(BTN_PRIMARY, "px-2.5 py-1.5 text-xs")} disabled={busyKeys || running}>
                          {busyKeys ? <Spinner className="size-3.5" /> : <Icon name="key" className="size-3.5" />}
                          Add
                        </button>
                      </div>
                      <p className="text-[10px] leading-relaxed text-slate-500">
                        Keys are validated against the provider as soon as you add them (some providers consume one
                        credit). Multi-select keys to rotate across them.
                      </p>
                    </form>

                    {keyMessage && (
                      <p
                        className={cn(
                          "rounded-md border px-2 py-1.5 text-[11px] leading-relaxed",
                          keyMessage.tone === "ok"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : keyMessage.tone === "bad"
                              ? "border-rose-200 bg-rose-50 text-rose-700"
                              : keyMessage.tone === "warn"
                                ? "border-amber-200 bg-amber-50 text-amber-800"
                                : "border-sky-200 bg-sky-50 text-sky-800",
                        )}
                      >
                        {keyMessage.message}
                      </p>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-100 bg-slate-50/70">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-2.5 py-2 text-left"
                      onClick={() => setDiagOpen((value) => !value)}
                    >
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                        <Icon name="flask" className="size-3.5 text-violet-700" /> Test &amp; debug request
                      </span>
                      <Icon name="chevron" className={cn("size-3.5 text-slate-500 transition", diagOpen && "rotate-180")} />
                    </button>
                    {diagOpen && (
                      <div className="space-y-2 border-t border-slate-100 p-2.5">
                        <p className="text-[10.5px] leading-relaxed text-slate-500">
                          Sends one real request and shows the exact HTTP status, URL and raw JSON — the fastest way to
                          see why a provider rejects your key.
                        </p>
                        <div className="grid gap-1.5 sm:grid-cols-2">
                          <input
                            value={testEmail}
                            onChange={(event) => setTestEmail(event.target.value)}
                            placeholder="test@example.com"
                            className={cn(INPUT, "py-1.5 text-[11.5px]")}
                          />
                          <select
                            value={testKeyId}
                            onChange={(event) => setTestKeyId(event.target.value)}
                            className={cn(INPUT, "py-1.5 text-[11.5px]")}
                          >
                            <option value="">First saved key</option>
                            {providerKeys.map((key) => (
                              <option key={key.id} value={key.id}>
                                {key.label} ({key.masked})
                              </option>
                            ))}
                          </select>
                        </div>
                        <input
                          value={testKeySecret}
                          onChange={(event) => setTestKeySecret(event.target.value)}
                          type="password"
                          autoComplete="off"
                          placeholder="…or paste an unsaved key to test"
                          className={cn(INPUT, "mono py-1.5 text-[11.5px]")}
                        />
                        <button
                          type="button"
                          className={cn(BTN_SECONDARY, "w-full py-1.5 text-xs")}
                          onClick={testConnection}
                          disabled={testing || running || (providerKeys.length === 0 && !testKeySecret.trim())}
                        >
                          {testing ? <Spinner className="size-3.5" /> : <Icon name="play" className="size-3.5" />}
                          Send test request
                        </button>

                        {diag && (
                          <div className="animate-rise space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={diag.ok ? "ok" : "bad"}>
                                <Dot tone={diag.ok ? "ok" : "bad"} />
                                {diag.ok ? "Request succeeded" : `Failed${diag.errorKind ? ` · ${diag.errorKind}` : ""}`}
                              </Badge>
                              <Badge tone={diag.httpStatus && diag.httpStatus < 300 ? "neutral" : "warn"}>
                                HTTP {diag.httpStatus ?? "—"}
                              </Badge>
                              <Badge tone="neutral">{diag.durationMs} ms</Badge>
                              {diag.outcome && <Badge tone="violet">{diag.outcome.category}</Badge>}
                            </div>
                            <div className="mono break-all rounded-md border border-slate-100 bg-slate-50 px-2 py-1.5 text-[10px] leading-relaxed text-slate-500">
                              {diag.request.method} {diag.request.url || "no request sent"}
                            </div>
                            {diag.error && (
                              <p className="rounded-md border border-rose-200 bg-rose-50 px-2 py-1.5 text-[11px] leading-relaxed text-rose-700">
                                {diag.error}
                              </p>
                            )}
                            {diagAttempts.map((attempt, index) => (
                              <details key={`${attempt.url}-${index}`} className="rounded-md border border-slate-100 bg-slate-50">
                                <summary className="cursor-pointer px-2 py-1.5 text-[10.5px] text-slate-500">
                                  Attempt {index + 1} · HTTP {attempt.status} ·{" "}
                                  <span className="mono">{new URL(attempt.url, "https://local").pathname}</span>
                                </summary>
                                <pre className="mono max-h-52 overflow-auto border-t border-slate-100 p-2 text-[10px] leading-relaxed text-slate-500">
                                  {JSON.stringify(attempt.body, null, 2)}
                                </pre>
                              </details>
                            ))}
                            <button
                              type="button"
                              className={cn(BTN_GHOST, "text-[10.5px]")}
                              onClick={async () => {
                                await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
                                setNotice({ tone: "ok", message: "Diagnostics copied to the clipboard." });
                              }}
                            >
                              <Icon name="copy" className="size-3" /> Copy diagnostics
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            )}

            <Card>
              <StepHeader
                step={mode === "api" || mode === "smtp" ? 3 : 2}
                title="Email list"
                subtitle="One address per line, or comma / semicolon separated. CSV files work too."
                right={<Badge tone={parsedCount > 0 ? "ok" : "neutral"}>{parsedCount} parsed</Badge>}
              />
              <div className="space-y-2.5 p-3">
                <textarea
                  value={text}
                  onChange={(event) => {
                    setText(event.target.value);
                    setFileName(null);
                  }}
                  placeholder={"ada@example.com\ngrace@company.org\nteam@agency.co"}
                  className={cn(INPUT, "mono h-36 resize-y py-2 text-[12px] leading-relaxed")}
                  disabled={running}
                  spellCheck={false}
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className={cn(BTN_SECONDARY, "px-2 py-1 text-[11px]")}
                    onClick={() => fileRef.current?.click()}
                    disabled={running}
                  >
                    <Icon name="upload" className="size-3" /> Upload file
                  </button>
                  <button type="button" className={cn(BTN_GHOST, "text-[11px]")} onClick={loadSample} disabled={running}>
                    <Icon name="flask" className="size-3" /> Sample
                  </button>
                  <button
                    type="button"
                    className={cn(BTN_GHOST, "text-[11px]")}
                    onClick={() => {
                      setText("");
                      setFileName(null);
                      if (fileRef.current) fileRef.current.value = "";
                    }}
                    disabled={running}
                  >
                    <Icon name="x" className="size-3" /> Clear
                  </button>
                  <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                    <input
                      type="checkbox"
                      checked={hasHeader}
                      onChange={(event) => setHasHeader(event.target.checked)}
                      className="size-3.5 accent-emerald-500"
                    />
                    Has header row
                  </label>
                </div>
                {fileName && (
                  <p className="flex items-center gap-1 truncate text-[10.5px] text-slate-500">
                    <Icon name="check" className="size-3 text-emerald-600" /> {fileName}
                  </p>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.csv,text/plain,text/csv"
                  onChange={onFile}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={runChecks}
                  disabled={runDisabled}
                  className={cn(BTN_PRIMARY, "w-full py-2.5 text-sm")}
                >
                  {running ? <Spinner className="size-4" /> : <Icon name="play" className="size-4" />}
                  {running
                    ? "Verifying…"
                    : mode === "api"
                      ? `Verify via ${meta.name}`
                      : mode === "smtp"
                        ? "Verify over port 25"
                        : "Run DNS checks"}
                </button>
                {mode === "api" && providerKeys.length > 0 && providerKeys.every((key) => key.status !== "valid") && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[10.5px] leading-relaxed text-amber-800">
                    None of your {meta.name} keys passed validation. Use “Test &amp; debug request” to see the provider’s
                    exact response before running a large list.
                  </p>
                )}
                <p className="text-[10px] leading-relaxed text-slate-500">
                  {mode === "api"
                    ? "API mode caps at 2,000 addresses per run. Invalid-syntax addresses are never sent to the provider."
                    : mode === "smtp"
                      ? "Port 25 caps at 1,000 addresses per run, 10 per batch, and pauses after every cool-down interval. Port 25 must be open on this server."
                      : "DNS mode caps at 5,000 addresses per run. Domains are de-duplicated and cached per run."}
                </p>
              </div>
            </Card>

            <DeliveryPanel
              telegram={telegram}
              deliveries={deliveries}
              busy={telegramBusy}
              sending={sendingDelivery}
              chats={telegramChats}
              discoveryMessage={telegramMessage}
              autoSend={autoSend}
              onToggleAutoSend={toggleAutoSend}
              onSave={saveTelegram}
              onDiscover={discoverTelegram}
              onTest={testTelegram}
              onClear={clearTelegram}
              hasJob={Boolean(job)}
              filteredCount={filteredCount}
              totalCount={results.length}
              onSend={sendToTelegram}
            />

            <Card className="p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
                <Icon name="shield" className="size-3.5 text-emerald-600" /> What runs where
              </div>
              <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-500">
                <li className="flex gap-1.5">
                  <span className="mt-1 size-1 shrink-0 rounded-full bg-emerald-400/70" />
                  DNS: MX, A/AAAA fallback, SPF policy and DMARC policy per unique domain.
                </li>
                <li className="flex gap-1.5">
                  <span className="mt-1 size-1 shrink-0 rounded-full bg-sky-400/70" />
                  Hygiene: duplicates, role mailboxes, disposable domains, free providers, near-miss typos.
                </li>
                <li className="flex gap-1.5">
                  <span className="mt-1 size-1 shrink-0 rounded-full bg-violet-400/70" />
                  Provider: key pool health, retry on another key, full raw-response diagnostics.
                </li>
                <li className="flex gap-1.5">
                  <span className="mt-1 size-1 shrink-0 rounded-full bg-slate-300" />
                  No SMTP/port-25 probing, no proxy scraping. Use lists you have permission to contact.
                </li>
              </ul>
              {loadingJob && (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-sky-700">
                  <Spinner className="size-3" /> Loading saved run…
                </p>
              )}
            </Card>
          </div>

          <div className="min-w-0">
            <ResultsPanel
              mode={mode}
              job={job}
              results={results}
              running={running}
              progress={progress}
              filters={filters}
              onToggleFilter={(id) =>
                setFilters((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
              }
              onClearFilters={() => setFilters([])}
              query={query}
              onQuery={setQuery}
              presets={presets}
              onApplyPreset={(preset) => {
                switchMode(preset.mode);
                setFilters(preset.filters);
                setNotice({ tone: "info", message: `Applied preset “${preset.name}”.` });
              }}
              onDeletePreset={deletePreset}
              onSavePreset={savePreset}
              onSendToTelegram={(scope) => sendToTelegram(scope)}
              telegramReady={Boolean(telegram?.configured && telegram.chatId && telegram.status !== "invalid")}
              sendingDelivery={sendingDelivery}
              coolDownSeconds={coolDownUntil > now ? Math.ceil((coolDownUntil - now) / 1000) : 0}
              history={history}
              onOpenJob={(id) => void loadJob(id)}
              onDeleteJob={deleteJob}
              notice={notice}
              onLoadSample={loadSample}
              keyHealth={keyHealth}
              onClearResults={clearResults}
              busyPresets={busyPresets}
            />
          </div>
        </div>

        <footer className="mt-8 flex flex-col items-center justify-between gap-2 border-t border-slate-100 pt-4 text-[11px] text-slate-500 sm:flex-row">
          <p>Provider verdicts are supplied by third parties; DNS checks are signals, not mailbox proof.</p>
          <p className="flex items-center gap-1.5">
            <Icon name="database" className="size-3" /> Runs, keys and presets stored in PostgreSQL
          </p>
        </footer>
      </main>
    </div>
  );
}
