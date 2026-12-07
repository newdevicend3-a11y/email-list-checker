export type Mode = "dns" | "api" | "smtp";

export type Category =
  | "deliverable"
  | "risky"
  | "invalid"
  | "disposable"
  | "unknown"
  | "error"
  | "skipped";

export type DnsStatus = "mx" | "a" | "none" | "error" | "skipped";
export type SpfStatus =
  | "strict"
  | "soft"
  | "neutral"
  | "permissive"
  | "multiple"
  | "missing"
  | "error"
  | "skipped";
export type DmarcStatus =
  | "reject"
  | "quarantine"
  | "none"
  | "missing"
  | "error"
  | "skipped";

export type SmtpStatus =
  | "accepted"
  | "rejected"
  | "catch_all"
  | "greylisted"
  | "blocked"
  | "unreachable"
  | "timeout"
  | "unknown"
  | "skipped";

export interface SmtpConfig {
  port: number;
  helo: string;
  mailFrom: string;
  connectTimeoutMs: number;
  commandTimeoutMs: number;
  batchSize: number;
  batchDelayMs: number;
  perDomainDelayMs: number;
  perDomainLimit: number;
  catchAllProbe: boolean;
  escalateOnBlocks: boolean;
}

export type EmailFlag =
  | "duplicate"
  | "role"
  | "disposable"
  | "free"
  | "typo"
  | "no_mx"
  | "spf_missing"
  | "dmarc_missing"
  | "api_disposable"
  | "api_risky";

export interface EmailResult {
  rowIndex: number;
  email: string;
  local: string;
  domain: string;
  syntaxOk: boolean;
  syntaxReasons: string[];
  dnsStatus: DnsStatus;
  dnsDetail: string;
  mxHosts: string[];
  spfStatus: SpfStatus;
  spfDetail: string;
  dmarcStatus: DmarcStatus;
  dmarcDetail: string;
  providerStatus: string | null;
  providerCategory: Category | null;
  providerDetail: string | null;
  providerKey: string | null;
  smtpStatus?: SmtpStatus | null;
  smtpCode?: number | null;
  smtpHost?: string | null;
  smtpLatencyMs?: number | null;
  smtpDetail?: string | null;
  smtpCatchAll?: boolean;
  suggestion: string | null;
  flags: EmailFlag[];
  notes: string[];
  apiRaw?: unknown;
}

export interface ProviderConfig {
  verifyUrl?: string;
  validateUrl?: string;
  baseUrl?: string;
  depth?: string;
  smtp?: Partial<SmtpConfig>;
}

export interface KeyHealthEntry {
  keyId: string;
  label: string;
  state: "ready" | "auth_failed" | "rate_limited" | "no_credits";
  detail: string;
  failures: number;
}

export interface KeyRecord {
  id: string;
  provider: string;
  label: string;
  masked: string;
  status: "valid" | "invalid" | "error" | "unchecked";
  statusMessage: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface JobSummary {
  id: string;
  label: string;
  mode: Mode;
  provider: string | null;
  total: number;
  processed: number;
  status: "queued" | "running" | "completed" | "failed";
  error: string | null;
  counts: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface JobDetail extends JobSummary {
  items: EmailResult[];
  keyHealth: KeyHealthEntry[];
  keyIds: string[];
}

export interface PresetRecord {
  id: string;
  name: string;
  mode: Mode;
  filters: string[];
  createdAt: string;
}

export interface DiagnosticResult {
  ok: boolean;
  provider: string;
  email: string;
  request: { method: string; url: string; headers: Record<string, string> };
  httpStatus: number | null;
  durationMs: number;
  response: unknown;
  errorKind?: string;
  error?: string;
  outcome?: {
    status: string;
    label: string;
    category: Category;
    detail: string;
  };
}

export interface StepResponse {
  jobId: string;
  processed: number;
  total: number;
  done: boolean;
  status: JobSummary["status"];
  items: EmailResult[];
  keyHealth: KeyHealthEntry[];
  /** Milliseconds the client should wait before requesting the next batch (SMTP throttling). */
  nextDelayMs?: number;
  error?: string;
}

export type TelegramStatus = "valid" | "invalid" | "error" | "unchecked";

export interface TelegramSettings {
  configured: boolean;
  source: "saved" | "env" | "none";
  label: string;
  maskedToken: string | null;
  chatId: string | null;
  status: TelegramStatus;
  statusMessage: string | null;
  lastCheckedAt: string | null;
}

export interface TelegramChatRecord {
  id: string;
  type: string;
  title: string;
  username: string | null;
}

export interface DeliveryRecord {
  id: string;
  jobId: string | null;
  jobLabel: string;
  channel: string;
  target: string;
  format: string;
  scope: string;
  rowCount: number;
  status: "sent" | "failed";
  detail: string | null;
  createdAt: string;
}

export interface ExportPayload {
  filename: string;
  csv: string;
  rows: number;
  total: number;
  mode: Mode;
  filters: string[];
}
