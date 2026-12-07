import { isProviderId, providerMeta, type ProviderId } from "@/lib/provider-meta";
import type { Category, KeyHealthEntry, ProviderConfig } from "@/lib/types";

export type ProviderErrorKind =
  | "auth"
  | "rate_limit"
  | "no_credits"
  | "bad_request"
  | "not_found"
  | "http"
  | "network"
  | "config"
  | "unknown";

export class ProviderError extends Error {
  kind: ProviderErrorKind;
  httpStatus: number | null;
  raw: unknown;
  requestUrl: string | null;
  method: string | null;

  constructor(
    kind: ProviderErrorKind,
    message: string,
    options: { httpStatus?: number | null; raw?: unknown; requestUrl?: string | null; method?: string | null } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
    this.httpStatus = options.httpStatus ?? null;
    this.raw = options.raw ?? null;
    this.requestUrl = options.requestUrl ?? null;
    this.method = options.method ?? null;
  }
}

interface TraceEntry {
  url: string;
  method: string;
  headers: Record<string, string>;
  status: number;
  body: unknown;
}

interface HttpResult {
  status: number;
  ok: boolean;
  body: unknown;
  text: string;
  headers: Headers;
  url: string;
  method: string;
}

const TIMEOUT_MS = 25_000;

async function httpRequest(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  trace?: TraceEntry[],
): Promise<HttpResult> {
  const method = init.method ?? "GET";
  const headers = { accept: "application/json", ...(init.headers ?? {}) };
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: init.body,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new ProviderError(
      "network",
      `Could not reach ${new URL(url).host} (${cause}). Check outbound network access or the endpoint configuration.`,
      { requestUrl: url, method },
    );
  }
  const text = await response.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = text;
  }
  if (trace) {
    trace.push({
      url,
      method,
      headers: Object.fromEntries(
        Object.entries(headers).map(([key, value]) => [
          key,
          /key|auth|token/i.test(key) ? maskKey(value.replace(/^(Bearer|Token)\s+/i, "")) : value,
        ]),
      ),
      status: response.status,
      body,
    });
  }
  return { status: response.status, ok: response.ok, body, text, headers: response.headers, url, method };
}

export function maskKey(secret: string): string {
  const clean = secret.trim();
  if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}

const toRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function asRecord(value: unknown, ...keys: string[]): Record<string, unknown> | null {
  let current: unknown = value;
  for (const key of keys) {
    current = toRecord(current)[key];
  }
  const record = toRecord(current);
  return Object.keys(record).length > 0 ? record : null;
}

function getString(source: unknown, ...keys: string[]): string | null {
  const record = toRecord(source);
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return null;
}

function getNumber(source: unknown, ...keys: string[]): number | null {
  const record = toRecord(source);
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function getBoolean(source: unknown, ...keys: string[]): boolean | null {
  const record = toRecord(source);
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized === "true") return true;
      if (normalized === "false") return false;
    }
  }
  return null;
}

const snippet = (raw: unknown, max = 320): string => {
  const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const humanize = (value: string): string =>
  value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\w/, (char) => char.toUpperCase()) || "Unknown";

export interface RawVerdict {
  status: string;
  label: string;
  category: Category;
  detail: string;
  raw: unknown;
  httpStatus: number | null;
}

export interface ValidateOutcome {
  ok: boolean;
  status: "valid" | "invalid" | "error";
  message: string;
  raw?: unknown;
  httpStatus: number | null;
}

export interface ResolvedKey {
  id: string;
  label: string;
  secret: string;
}

/** Provider-agnostic status → category mapping. */
export function categorizeStatus(rawStatus: string, raw?: unknown): Category {
  const status = rawStatus.toLowerCase().replace(/[_-]+/g, " ").trim();

  if (/spam.?trap|abuse|do not mail|complainer/.test(status)) return "invalid";
  if (/disposable|temp.?mail|throwaway/.test(status)) return "disposable";
  if (/catch.?all|accept.?all|risky|role|low.?confidence|greylist/.test(status)) return "risky";
  if (/invalid|undeliverable|bounce|rejected|bad|not.?found|nonexistent|no.?such|no mx|no mx record|invalid domain|invalid email|exceeded|refunded/.test(status)) {
    return "invalid";
  }
  if (/^(valid|deliverable|safe|safe to send|ok|success|accepted|verified|likely.?valid)$/.test(status)) return "deliverable";
  if (/^valid |deliverable|accepted|verified/.test(status)) return "deliverable";
  if (/(^|\s)(valid|deliverable)(\s|$)/.test(status)) return "deliverable";
  if (/unknown|indeterminate|pending|processing|timeout|no connect|unavailable|unexpected|error/.test(status)) return "unknown";

  const record = toRecord(raw);
  const data = asRecord(record, "data") ?? asRecord(record, "result") ?? record;
  if (getBoolean(data, "is_deliverable", "deliverable", "is_valid", "valid", "safe_to_send", "smtp_check", "smtp_valid") === true) {
    return "deliverable";
  }
  if (getBoolean(data, "disposable", "is_disposable") === true) return "disposable";
  if (getBoolean(data, "is_deliverable", "deliverable", "is_valid", "valid") === false) return "invalid";
  return "unknown";
}

const CATEGORY_LABEL: Record<Category, string> = {
  deliverable: "Valid",
  risky: "Risky",
  invalid: "Invalid",
  disposable: "Disposable",
  unknown: "Unknown",
  error: "Error",
  skipped: "Skipped",
};

export function makeVerdict(input: {
  status?: string | null;
  category?: Category;
  detail?: string;
  raw: unknown;
  httpStatus?: number | null;
}): RawVerdict {
  const status = (input.status ?? "").trim() || "unknown";
  const category = input.category ?? categorizeStatus(status, input.raw);
  return {
    status,
    label: status.toLowerCase() === "unknown" ? CATEGORY_LABEL[category] : humanize(status),
    category,
    detail: (input.detail ?? "").trim().slice(0, 400),
    raw: input.raw,
    httpStatus: input.httpStatus ?? null,
  };
}

function joinedDetail(parts: Array<string | null | undefined | false>): string {
  return parts
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" · ")
    .slice(0, 380);
}

function flagDetail(source: unknown): string {
  const record = toRecord(source);
  const data = asRecord(record, "data") ?? record;
  const parts: string[] = [];
  const pairs: Array<[string, string]> = [
    ["disposable", "disposable"],
    ["accept_all", "accept-all"],
    ["role", "role"],
    ["free", "free"],
    ["mx_found", "mx"],
    ["smtp_check", "smtp"],
    ["is_disposable", "disposable"],
    ["is_role", "role"],
    ["is_free", "free"],
    ["is_catchall", "catch-all"],
    ["catch_all", "catch-all"],
  ];
  const seen = new Set<string>();
  for (const [key, label] of pairs) {
    if (seen.has(label)) continue;
    const value = getBoolean(data, key);
    if (value === true) {
      parts.push(label);
      seen.add(label);
    }
  }
  return parts.join(", ");
}

type VerifyFn = (secret: string, email: string, config: ProviderConfig, trace?: TraceEntry[]) => Promise<RawVerdict>;

interface ProviderImpl {
  validate: (secret: string, config: ProviderConfig, trace?: TraceEntry[]) => Promise<ValidateOutcome>;
  verify: VerifyFn;
}

const encode = encodeURIComponent;

function assertOk(result: HttpResult, provider: string, authStatuses: number[] = [401, 403]): void {
  if (authStatuses.includes(result.status)) {
    throw new ProviderError("auth", `${provider} rejected this key (HTTP ${result.status}). ${snippet(result.body, 200)}`, {
      httpStatus: result.status,
      raw: result.body,
      requestUrl: result.url,
      method: result.method,
    });
  }
  if (result.status === 402) {
    throw new ProviderError("no_credits", `${provider} accepted the key but the account has insufficient credits (HTTP 402).`, {
      httpStatus: 402,
      raw: result.body,
      requestUrl: result.url,
      method: result.method,
    });
  }
  if (result.status === 429) {
    throw new ProviderError("rate_limit", `${provider} rate limit reached (HTTP 429). Rotate to another key or slow down.`, {
      httpStatus: 429,
      raw: result.body,
      requestUrl: result.url,
      method: result.method,
    });
  }
  if (result.status === 404 || result.status === 405) {
    throw new ProviderError("not_found", `${provider} endpoint not found (HTTP ${result.status}) at ${new URL(result.url).pathname}. Check the provider URL/base URL.`, {
      httpStatus: result.status,
      raw: result.body,
      requestUrl: result.url,
      method: result.method,
    });
  }
  if (!result.ok) {
    throw new ProviderError("http", `${provider} returned HTTP ${result.status}: ${snippet(result.body)}`, {
      httpStatus: result.status,
      raw: result.body,
      requestUrl: result.url,
      method: result.method,
    });
  }
}

/* ------------------------------------------------------------------ BounceZero */
const bounceZeroBase = (config: ProviderConfig) =>
  (config.baseUrl?.trim() || process.env.BOUNCEZERO_BASE_URL?.trim() || "https://api.bouncezero.io").replace(/\/+$/, "");

const LEGACY_BOUNCEZERO_BASE = "https://app.bouncezero.io";

async function bounceZeroRequest(
  secret: string,
  email: string,
  config: ProviderConfig,
  trace?: TraceEntry[],
): Promise<HttpResult> {
  const base = bounceZeroBase(config);
  const payload = JSON.stringify({ email, ...(config.depth ? { depth: config.depth } : {}) });
  const primary = await httpRequest(
    `${base}/api/v1/verify`,
    { method: "POST", headers: { "content-type": "application/json", "X-API-Key": secret }, body: payload },
    trace,
  );
  if (primary.status !== 404 && primary.status !== 405) return primary;

  // Legacy endpoint used by the previous build: app.bouncezero.io + Bearer auth.
  return httpRequest(
    `${LEGACY_BOUNCEZERO_BASE}/api/v1/verify/single`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "X-API-Key": secret, authorization: `Bearer ${secret}` },
      body: payload,
    },
    trace,
  );
}

const bounceZero: ProviderImpl = {
  validate: async (secret, config, trace) => {
    const result = await bounceZeroRequest(secret, "test@example.com", config, trace);
    if ([401, 403].includes(result.status)) {
      return { ok: false, status: "invalid", message: `Key rejected (HTTP ${result.status}). BounceZero expects X-API-Key with a bz_live_ key.`, raw: result.body, httpStatus: result.status };
    }
    if (result.status === 402) {
      return { ok: true, status: "valid", message: "Key is valid — account has no credits left (HTTP 402).", raw: result.body, httpStatus: 402 };
    }
    if ([404, 405].includes(result.status)) {
      return { ok: false, status: "error", message: `Endpoint not found (HTTP ${result.status}) at ${new URL(result.url).pathname}. Set a custom base URL if your account uses a different host.`, raw: result.body, httpStatus: result.status };
    }
    if ([429, 500, 502, 503].includes(result.status)) {
      return { ok: false, status: "error", message: `Key could not be confirmed (HTTP ${result.status}). Try again shortly.`, raw: result.body, httpStatus: result.status };
    }
    if (result.status === 422) {
      return { ok: true, status: "valid", message: "Key accepted (HTTP 422 on the test address — auth passed).", raw: result.body, httpStatus: 422 };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    const body = toRecord(result.body);
    const score = getNumber(body, "score");
    return {
      ok: true,
      status: "valid",
      message: `Key valid — test verification returned ${getString(body, "classification", "status") ?? "a result"}${score !== null ? ` (score ${score})` : ""}.`,
      raw: result.body,
      httpStatus: result.status,
    };
  },
  verify: async (secret, email, config, trace) => {
    const result = await bounceZeroRequest(secret, email, config, trace);
    assertOk(result, "BounceZero");
    const body = toRecord(result.body);
    const data = asRecord(body, "data") ?? asRecord(body, "result") ?? body;
    const metadata = asRecord(data, "metadata") ?? asRecord(body, "metadata") ?? {};
    const checks = asRecord(data, "checks") ?? {};
    const internal = getString(metadata, "internal_classification");
    const classification = getString(data, "classification", "status", "result", "state", "verdict", "deliverability");
    const risk = getString(data, "risk_level", "riskLevel");
    const score = getNumber(data, "score");
    const explanation = getString(data, "explanation", "reason", "message");

    let status = classification ?? internal ?? "unknown";
    if (getBoolean(checks, "not_disposable") === false) status = "disposable";
    else if (getBoolean(checks, "not_catch_all") === false || getBoolean(metadata, "catch_all_unresolved") === true) status = "catch_all";
    else if (internal && !/verified|likely_valid/i.test(internal)) status = internal;

    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        internal ? `internal: ${internal}` : null,
        risk ? `risk: ${risk}` : null,
        score !== null ? `score ${score}` : null,
        explanation,
        getBoolean(metadata, "refunded") === true ? "credit refunded (unverified)" : null,
      ]),
    });
  },
};

/* -------------------------------------------------- QuickEmailVerification */
async function qevRequest(secret: string, email: string, mode: "verify" | "sandbox", trace?: TraceEntry[]) {
  const path = mode === "sandbox" ? "/v1/verify/sandbox" : "/v1/verify";
  return httpRequest(
    `https://api.quickemailverification.com${path}?email=${encode(email)}&apikey=${encode(secret)}`,
    {},
    trace,
  );
}

function qevFailure(result: HttpResult): ProviderError {
  const body = toRecord(result.body);
  const message = getString(body, "message", "error", "errors") ?? snippet(result.body, 180);
  if (result.status === 402 || /credit|quota|balance/i.test(message)) {
    return new ProviderError("no_credits", `QuickEmailVerification: ${message} (HTTP ${result.status})`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
  }
  if (result.status === 429 || /rate|too many/i.test(message)) {
    return new ProviderError("rate_limit", `QuickEmailVerification rate limit: ${message}`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
  }
  if (result.status === 401 || /api.?key|unauthor|authentic/i.test(message)) {
    return new ProviderError("auth", `QuickEmailVerification rejected the key: ${message}`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
  }
  return new ProviderError("http", `QuickEmailVerification error: ${message} (HTTP ${result.status})`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
}

function qevBodyFailed(body: unknown): boolean {
  const success = getBoolean(toRecord(body), "success");
  return success === false;
}

const quickemailverification: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    let result = await qevRequest(secret, "valid@example.com", "sandbox", trace);
    if ([400, 404, 405].includes(result.status)) {
      result = await qevRequest(secret, "test@example.com", "verify", trace);
    }
    if ([401, 403].includes(result.status)) {
      return { ok: false, status: "invalid", message: "Key rejected by QuickEmailVerification (HTTP 401). Double-check the key in API Settings.", raw: result.body, httpStatus: result.status };
    }
    if (result.status === 402) {
      return { ok: true, status: "valid", message: "Key is valid but the account is out of credits (HTTP 402).", raw: result.body, httpStatus: 402 };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${getString(result.body, "message") ?? snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    if (qevBodyFailed(result.body)) {
      const message = getString(result.body, "message") ?? "Request reported success=false";
      const isAuth = /api.?key|unauthor/i.test(message);
      return { ok: false, status: isAuth ? "invalid" : "error", message, raw: result.body, httpStatus: result.status };
    }
    const credits = result.headers.get("x-qev-remaining-credits");
    return {
      ok: true,
      status: "valid",
      message: `Key valid${credits ? ` — ${credits} credits remaining` : ""}.`,
      raw: result.body,
      httpStatus: result.status,
    };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await qevRequest(secret, email, "verify", trace);
    if ([401, 402, 403, 429].includes(result.status)) throw qevFailure(result);
    assertOk(result, "QuickEmailVerification");
    if (qevBodyFailed(result.body)) throw qevFailure(result);

    const body = toRecord(result.body);
    let status = getString(body, "result", "status") ?? "unknown";
    const reason = getString(body, "reason");
    if (getBoolean(body, "disposable") === true) status = "disposable";
    else if (getBoolean(body, "accept_all") === true && categorizeStatus(status) === "deliverable") status = "accept_all";
    else if (getBoolean(body, "safe_to_send") === false && categorizeStatus(status) === "deliverable") status = "risky";

    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        reason,
        getBoolean(body, "accept_all") === true ? "accept-all" : null,
        getBoolean(body, "disposable") === true ? "disposable" : null,
        getBoolean(body, "role") === true ? "role" : null,
        getString(body, "did_you_mean") ? `did you mean ${getString(body, "did_you_mean")}` : null,
        getString(body, "mx_record"),
      ]),
    });
  },
};

/* ---------------------------------------------------------------- ZeroBounce */
const zerobounce: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://api.zerobounce.net/v2/getcredits?api_key=${encode(secret)}`, {}, trace);
    assertOk(result, "ZeroBounce");
    const body = toRecord(result.body);
    const error = getString(body, "error");
    if (error) {
      const invalid = /invalid api key|invalid key|not authorized/i.test(error);
      return { ok: false, status: invalid ? "invalid" : "error", message: error, raw: result.body, httpStatus: result.status };
    }
    const credits = getNumber(body, "Credits");
    return {
      ok: true,
      status: "valid",
      message: credits !== null ? `Key valid — ${credits} credits remaining.` : "Key valid.",
      raw: result.body,
      httpStatus: result.status,
    };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(
      `https://api.zerobounce.net/v2/validate?api_key=${encode(secret)}&email=${encode(email)}&ip_address=`,
      {},
      trace,
    );
    assertOk(result, "ZeroBounce");
    const body = toRecord(result.body);
    const error = getString(body, "error");
    if (error) {
      const kind = /invalid api key|invalid key/i.test(error) ? "auth" : /credit/i.test(error) ? "no_credits" : "http";
      throw new ProviderError(kind, `ZeroBounce: ${error}`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
    }
    const status = getString(body, "status") ?? "unknown";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getString(body, "sub_status"),
        getString(body, "did_you_mean") ? `did you mean ${getString(body, "did_you_mean")}` : null,
        getBoolean(body, "free_email") === true ? "free provider" : null,
        getBoolean(body, "mx_found") === false ? "no MX" : null,
      ]),
    });
  },
};

/* ------------------------------------------------------------------ Emailable */
const emailable: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://api.emailable.com/v1/verify?email=${encode("test@example.com")}&api_key=${encode(secret)}`, {}, trace);
    if ([401, 403].includes(result.status)) {
      return { ok: false, status: "invalid", message: `Key rejected (HTTP ${result.status}).`, raw: result.body, httpStatus: result.status };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    return { ok: true, status: "valid", message: `Key valid — test verification returned ${getString(result.body, "state") ?? "a response"} (1 credit used).`, raw: result.body, httpStatus: result.status };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://api.emailable.com/v1/verify?email=${encode(email)}&api_key=${encode(secret)}`, {}, trace);
    assertOk(result, "Emailable");
    const body = toRecord(result.body);
    let status = getString(body, "state", "status", "result") ?? "unknown";
    if (getBoolean(body, "disposable") === true) status = "disposable";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getString(body, "reason"),
        getString(body, "did_you_mean"),
        flagDetail(body),
        getNumber(body, "score") !== null ? `score ${getNumber(body, "score")}` : null,
      ]),
    });
  },
};

/* --------------------------------------------------------------------- Hunter */
const hunter: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://api.hunter.io/v2/account?api_key=${encode(secret)}`, {}, trace);
    assertOk(result, "Hunter");
    const body = toRecord(result.body);
    if (Array.isArray(body.errors) && body.errors.length > 0) {
      return { ok: false, status: "invalid", message: `Hunter: ${snippet(body.errors, 200)}`, raw: result.body, httpStatus: result.status };
    }
    const searches = asRecord(body, "data", "requests", "searches");
    return {
      ok: true,
      status: "valid",
      message: searches ? `Key valid — searches ${getNumber(searches, "used") ?? 0}/${getNumber(searches, "available") ?? 0}.` : "Key valid.",
      raw: result.body,
      httpStatus: result.status,
    };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://api.hunter.io/v2/email-verifier?email=${encode(email)}&api_key=${encode(secret)}`, {}, trace);
    assertOk(result, "Hunter");
    const body = toRecord(result.body);
    if (Array.isArray(body.errors) && body.errors.length > 0) {
      const first = toRecord(body.errors[0]);
      throw new ProviderError("http", `Hunter: ${getString(first, "details", "id") ?? snippet(body.errors, 180)}`, {
        httpStatus: result.status,
        raw: result.body,
        requestUrl: result.url,
        method: result.method,
      });
    }
    const data = asRecord(body, "data") ?? body;
    let status = getString(data, "status", "result") ?? "unknown";
    if (getBoolean(data, "disposable") === true) status = "disposable";
    else if (getBoolean(data, "accept_all") === true && categorizeStatus(status) === "deliverable") status = "accept_all";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getNumber(data, "score") !== null ? `score ${getNumber(data, "score")}` : null,
        getBoolean(data, "webmail") === true ? "webmail" : null,
        getBoolean(data, "accept_all") === true ? "accept-all" : null,
        flagDetail(data),
        getString(asRecord(data, "verification"), "comment"),
      ]),
    });
  },
};

/* ------------------------------------------------------------------- Abstract */
const abstract: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://emailvalidation.abstractapi.com/v1/?api_key=${encode(secret)}&email=${encode("test@example.com")}`, {}, trace);
    const error = asRecord(result.body, "error");
    if (error) {
      const message = getString(error, "message") ?? snippet(result.body, 160);
      return { ok: false, status: /key/i.test(message) ? "invalid" : "error", message, raw: result.body, httpStatus: result.status };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    return { ok: true, status: "valid", message: "Key valid (1 test request used).", raw: result.body, httpStatus: result.status };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://emailvalidation.abstractapi.com/v1/?api_key=${encode(secret)}&email=${encode(email)}`, {}, trace);
    const error = asRecord(result.body, "error");
    if (error) {
      throw new ProviderError("http", `Abstract API: ${getString(error, "message", "code") ?? snippet(result.body, 180)}`, {
        httpStatus: result.status,
        raw: result.body,
        requestUrl: result.url,
        method: result.method,
      });
    }
    assertOk(result, "Abstract API");
    const body = toRecord(result.body);
    let status = getString(body, "deliverability", "status", "result") ?? "unknown";
    if (getBoolean(body, "is_disposable") === true) status = "disposable";
    else if (getBoolean(body, "is_valid_format") === false) status = "invalid";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getNumber(body, "quality_score") !== null ? `quality ${getNumber(body, "quality_score")}` : null,
        flagDetail(body),
        getBoolean(body, "is_smtp_valid") === true ? "smtp valid" : getBoolean(body, "is_smtp_valid") === false ? "smtp failed" : null,
      ]),
    });
  },
};

/* -------------------------------------------------------------------- Kickbox */
const kickbox: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://api.kickbox.com/v2/verify?email=${encode("test@example.com")}&apikey=${encode(secret)}`, {}, trace);
    if ([401, 403].includes(result.status)) {
      return { ok: false, status: "invalid", message: `Kickbox rejected the key (HTTP ${result.status}): ${snippet(result.body, 140)}`, raw: result.body, httpStatus: result.status };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    return { ok: true, status: "valid", message: `Key valid — test returned ${getString(result.body, "result") ?? "a response"} (1 credit used).`, raw: result.body, httpStatus: result.status };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://api.kickbox.com/v2/verify?email=${encode(email)}&apikey=${encode(secret)}`, {}, trace);
    assertOk(result, "Kickbox");
    const body = toRecord(result.body);
    let status = getString(body, "result", "status") ?? "unknown";
    if (getBoolean(body, "disposable") === true) status = "disposable";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getString(body, "reason"),
        getString(body, "did_you_mean") ? `did you mean ${getString(body, "did_you_mean")}` : null,
        getNumber(body, "sendex") !== null ? `sendex ${getNumber(body, "sendex")}` : null,
        flagDetail(body),
      ]),
    });
  },
};

/* --------------------------------------------------------------- Mailboxlayer */
const mailboxlayer: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://apilayer.net/api/check?access_key=${encode(secret)}&email=${encode("test@example.com")}&smtp=1&format=1`, {}, trace);
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 160)}`, raw: result.body, httpStatus: result.status };
    }
    const error = asRecord(result.body, "error");
    if (error) {
      const type = getString(error, "type");
      const invalid = /invalid|missing|inactive/i.test(type ?? "") || getNumber(error, "code") === 101;
      return { ok: false, status: invalid ? "invalid" : "error", message: `${type ?? "Error"}: ${getString(error, "info") ?? ""}`, raw: result.body, httpStatus: result.status };
    }
    return { ok: true, status: "valid", message: "Access key valid (1 test request used).", raw: result.body, httpStatus: result.status };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://apilayer.net/api/check?access_key=${encode(secret)}&email=${encode(email)}&smtp=1&format=1`, {}, trace);
    if (!result.ok) assertOk(result, "Mailboxlayer");
    const body = toRecord(result.body);
    if (getBoolean(body, "success") === false) {
      const error = asRecord(body, "error");
      const message = getString(error, "info") ?? "Request failed";
      const kind = /invalid|inactive|missing/i.test(getString(error, "type") ?? "") ? "auth" : "http";
      throw new ProviderError(kind, `Mailboxlayer: ${message}`, { httpStatus: result.status, raw: result.body, requestUrl: result.url, method: result.method });
    }
    let status = "unknown";
    if (getBoolean(body, "format_valid") === false) status = "invalid";
    else if (getBoolean(body, "disposable") === true) status = "disposable";
    else if (getBoolean(body, "catch_all") === true) status = "catch_all";
    else if (getBoolean(body, "smtp_check") === true) status = "deliverable";
    else if (getBoolean(body, "mx_found") === false) status = "invalid";
    else if (getBoolean(body, "smtp_check") === false) status = "risky";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getNumber(body, "score") !== null ? `score ${getNumber(body, "score")}` : null,
        getBoolean(body, "mx_found") === false ? "no MX" : null,
        flagDetail(body),
      ]),
    });
  },
};

/* ------------------------------------------------------------------- DeBounce */
const debounce: ProviderImpl = {
  validate: async (secret, _config, trace) => {
    const result = await httpRequest(`https://api.debounce.io/v1/?api=${encode(secret)}&action=balance`, {}, trace);
    assertOk(result, "DeBounce");
    const body = result.body;
    if (getString(body, "success") === "0") {
      const error = getString(asRecord(body, "debounce"), "error") ?? snippet(body, 160);
      return { ok: false, status: /api|key|auth/i.test(error) ? "invalid" : "error", message: error, raw: body, httpStatus: result.status };
    }
    const balance = getNumber(body, "balance") ?? getNumber(asRecord(body, "debounce"), "balance");
    return { ok: true, status: "valid", message: balance !== null ? `Key valid — balance ${balance}.` : "Key valid.", raw: body, httpStatus: result.status };
  },
  verify: async (secret, email, _config, trace) => {
    const result = await httpRequest(`https://api.debounce.io/v1/?api=${encode(secret)}&email=${encode(email)}`, {}, trace);
    assertOk(result, "DeBounce");
    const body = toRecord(result.body);
    if (getString(body, "success") === "0") {
      throw new ProviderError("http", `DeBounce: ${getString(asRecord(body, "debounce"), "error") ?? snippet(result.body, 180)}`, {
        httpStatus: result.status,
        raw: result.body,
        requestUrl: result.url,
        method: result.method,
      });
    }
    const data = asRecord(body, "debounce") ?? body;
    let status = getString(data, "result", "code", "status") ?? "unknown";
    if (getBoolean(data, "disposable") === true || getString(data, "disposable") === "1") status = "disposable";
    return makeVerdict({
      status,
      raw: result.body,
      httpStatus: result.status,
      detail: joinedDetail([
        getString(data, "reason"),
        getString(data, "role") === "1" ? "role" : null,
        getString(data, "free") === "1" ? "free" : null,
        getString(data, "accept_all") === "1" ? "accept-all" : null,
      ]),
    });
  },
};

/* -------------------------------------------------------------------- Custom */
function fillTemplate(template: string, secret: string, email: string): string {
  return template
    .replaceAll("{email}", encode(email))
    .replaceAll("{key}", encode(secret))
    .replaceAll("{apikey}", encode(secret));
}

function interpretCustom(body: unknown): { status: string; category?: Category; detail: string } {
  const record = toRecord(body);
  const data = asRecord(record, "data") ?? asRecord(record, "result") ?? record;
  const status =
    getString(data, "status", "result", "deliverability", "state", "classification", "verdict", "email_status") ?? "";
  const booleanSignal =
    getBoolean(data, "is_deliverable", "deliverable", "is_valid", "valid", "safe_to_send", "smtp_check");
  const resolved = status || (booleanSignal === true ? "deliverable" : booleanSignal === false ? "invalid" : "unknown");
  const detail = joinedDetail([
    getString(data, "reason", "sub_status", "message", "detail", "description"),
    flagDetail(data),
  ]);
  return { status: resolved, detail };
}

const custom: ProviderImpl = {
  validate: async (secret, config, trace) => {
    const template = config.validateUrl?.trim() || config.verifyUrl?.trim();
    if (!template) throw new ProviderError("config", "Add a verify URL template (use {email} and {key}) before validating.");
    const url = fillTemplate(template, secret, "test@example.com");
    const result = await httpRequest(url, {}, trace);
    if ([401, 403].includes(result.status)) {
      return { ok: false, status: "invalid", message: `Endpoint rejected the key (HTTP ${result.status}).`, raw: result.body, httpStatus: result.status };
    }
    if (!result.ok) {
      return { ok: false, status: "error", message: `HTTP ${result.status}: ${snippet(result.body, 180)}`, raw: result.body, httpStatus: result.status };
    }
    return { ok: true, status: "valid", message: `Request succeeded — response: ${snippet(result.body, 120)}`, raw: result.body, httpStatus: result.status };
  },
  verify: async (secret, email, config, trace) => {
    const template = config.verifyUrl?.trim();
    if (!template) throw new ProviderError("config", "Add a verify URL template before running verifications.");
    const url = fillTemplate(template, secret, email);
    const result = await httpRequest(url, {}, trace);
    if ([401, 403].includes(result.status)) {
      throw new ProviderError("auth", `Custom endpoint rejected the key (HTTP ${result.status}).`, { httpStatus: result.status, raw: result.body, requestUrl: url });
    }
    assertOk(result, "Custom endpoint");
    const record = toRecord(result.body);
    const explicitError = record.error;
    if (explicitError && typeof explicitError === "string" && explicitError.trim()) {
      throw new ProviderError("http", `Custom endpoint error: ${explicitError}`, { httpStatus: result.status, raw: result.body, requestUrl: url });
    }
    const interpreted = interpretCustom(result.body);
    return makeVerdict({ status: interpreted.status, detail: interpreted.detail, raw: result.body, httpStatus: result.status });
  },
};

const IMPLEMENTATIONS: Record<ProviderId, ProviderImpl> = {
  bouncezero: bounceZero,
  quickemailverification,
  zerobounce,
  emailable,
  hunter,
  abstract,
  kickbox,
  mailboxlayer,
  debounce,
  custom,
};

export function assertProvider(value: string): ProviderId {
  if (!isProviderId(value)) throw new ProviderError("config", `Unknown provider "${value}".`);
  return value;
}

export async function validateProviderKey(
  provider: string,
  secret: string,
  config: ProviderConfig = {},
): Promise<ValidateOutcome> {
  const id = assertProvider(provider);
  const trace: TraceEntry[] = [];
  try {
    return await IMPLEMENTATIONS[id].validate(secret, config, trace);
  } catch (error) {
    if (error instanceof ProviderError) {
      return { ok: false, status: error.kind === "auth" ? "invalid" : "error", message: error.message, raw: error.raw, httpStatus: error.httpStatus };
    }
    return { ok: false, status: "error", message: (error as Error).message, httpStatus: null };
  }
}

export async function verifyOneAddress(
  provider: string,
  secret: string,
  email: string,
  config: ProviderConfig = {},
): Promise<RawVerdict> {
  const id = assertProvider(provider);
  return IMPLEMENTATIONS[id].verify(secret, email, config);
}

export interface DiagnoseOutcome {
  verdict: RawVerdict | null;
  error: ProviderError | null;
  trace: TraceEntry[];
}

/** Runs one real request and returns the raw HTTP trace for debugging. */
export async function diagnoseProvider(
  provider: string,
  secret: string,
  email: string,
  config: ProviderConfig = {},
): Promise<DiagnoseOutcome> {
  const trace: TraceEntry[] = [];
  try {
    const id = assertProvider(provider);
    const verdict = await IMPLEMENTATIONS[id].verify(secret, email, config, trace);
    return { verdict, error: null, trace };
  } catch (error) {
    if (error instanceof ProviderError) return { verdict: null, error, trace };
    return {
      verdict: null,
      error: new ProviderError("unknown", (error as Error).message),
      trace,
    };
  }
}

export interface RotationResult {
  verdict: RawVerdict;
  keyId: string | null;
  keyLabel: string | null;
  health: KeyHealthEntry[];
}

/**
 * Verifies an address, rotating across every healthy key and marking keys that
 * are invalid, rate limited or out of credits so later batches skip them.
 */
export async function verifyWithRotation(
  provider: string,
  email: string,
  keys: ResolvedKey[],
  config: ProviderConfig,
  healthIn: KeyHealthEntry[],
): Promise<RotationResult> {
  const health: KeyHealthEntry[] = keys.map((key) => {
    const existing = healthIn.find((entry) => entry.keyId === key.id);
    return existing ? { ...existing } : { keyId: key.id, label: key.label, state: "ready", detail: "", failures: 0 };
  });

  if (keys.length === 0) {
    return {
      verdict: makeVerdict({ status: "error", category: "error", detail: "No API keys selected for this run.", raw: null }),
      keyId: null,
      keyLabel: null,
      health,
    };
  }

  const readyKeys = keys.filter((key) => {
    const entry = health.find((item) => item.keyId === key.id);
    return !entry || entry.state === "ready";
  });

  if (readyKeys.length === 0) {
    const reasons = health
      .map((entry) => `${entry.label}: ${entry.state.replace(/_/g, " ")}${entry.detail ? ` (${entry.detail})` : ""}`)
      .join("; ");
    return {
      verdict: makeVerdict({ status: "error", category: "error", detail: `No usable keys left. ${reasons}`, raw: null }),
      keyId: null,
      keyLabel: null,
      health,
    };
  }

  let lastError: ProviderError | null = null;

  for (const key of readyKeys) {
    const entry = health.find((item) => item.keyId === key.id)!;
    try {
      const verdict = await verifyOneAddress(provider, key.secret, email, config);
      entry.state = "ready";
      entry.failures = 0;
      entry.detail = "";
      return { verdict, keyId: key.id, keyLabel: key.label, health };
    } catch (error) {
      const providerError =
        error instanceof ProviderError
          ? error
          : new ProviderError("unknown", (error as Error).message ?? "Unknown provider error");
      lastError = providerError;
      if (providerError.kind === "auth") {
        entry.state = "auth_failed";
        entry.failures += 1;
        entry.detail = providerError.message;
        continue;
      }
      if (providerError.kind === "no_credits") {
        entry.state = "no_credits";
        entry.failures += 1;
        entry.detail = providerError.message;
        continue;
      }
      if (providerError.kind === "rate_limit") {
        entry.state = "rate_limited";
        entry.failures += 1;
        entry.detail = providerError.message;
        continue;
      }
      // Config/network/request errors are not key specific — stop early.
      return {
        verdict: makeVerdict({
          status: "error",
          category: "error",
          detail: providerError.message,
          raw: providerError.raw,
          httpStatus: providerError.httpStatus,
        }),
        keyId: key.id,
        keyLabel: key.label,
        health,
      };
    }
  }

  return {
    verdict: makeVerdict({
      status: "error",
      category: "error",
      detail: lastError?.message ?? "Every key failed.",
      raw: lastError?.raw ?? null,
      httpStatus: lastError?.httpStatus ?? null,
    }),
    keyId: null,
    keyLabel: null,
    health,
  };
}

export function providerDisplayName(provider: string): string {
  return providerMeta(provider).name;
}
