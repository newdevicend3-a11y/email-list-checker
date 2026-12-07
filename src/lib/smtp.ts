import net from "node:net";
import os from "node:os";
import { lookupPtr, lookupSpamhaus, resolveMxHosts } from "@/lib/dns";
import type { SmtpConfig, SmtpStatus } from "@/lib/types";

export const DEFAULT_SMTP_CONFIG: SmtpConfig = {
  port: 25,
  helo: "mail-checker.local",
  mailFrom: "postmaster@example.com",
  connectTimeoutMs: 10_000,
  commandTimeoutMs: 20_000,
  batchSize: 100,
  batchDelayMs: 180_000,
  perDomainDelayMs: 1_500,
  perDomainLimit: 25,
  catchAllProbe: true,
  escalateOnBlocks: true,
};

export const SMTP_LIMITS = {
  minBatchSize: 20,
  maxBatchSize: 500,
  minBatchDelayMs: 10_000,
  maxBatchDelayMs: 900_000,
  minPerDomainDelayMs: 250,
  maxPerDomainDelayMs: 15_000,
  minPerDomainLimit: 3,
  maxPerDomainLimit: 200,
  minConcurrency: 1,
  maxConcurrency: 3,
};

export function normalizeSmtpConfig(input?: Partial<SmtpConfig> | null): SmtpConfig {
  const clamp = (value: unknown, min: number, max: number, fallback: number) => {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.trunc(number)));
  };

  const text = (value: unknown, fallback: string, max = 120) => {
    const cleaned = typeof value === "string" ? value.trim() : "";
    return (cleaned || fallback).slice(0, max);
  };

  return {
    port: clamp(input?.port, 1, 65_535, DEFAULT_SMTP_CONFIG.port),
    helo: text(input?.helo, DEFAULT_SMTP_CONFIG.helo),
    mailFrom: text(input?.mailFrom, DEFAULT_SMTP_CONFIG.mailFrom),
    connectTimeoutMs: clamp(input?.connectTimeoutMs, 2_000, 60_000, DEFAULT_SMTP_CONFIG.connectTimeoutMs),
    commandTimeoutMs: clamp(input?.commandTimeoutMs, 2_000, 120_000, DEFAULT_SMTP_CONFIG.commandTimeoutMs),
    batchSize: clamp(input?.batchSize, SMTP_LIMITS.minBatchSize, SMTP_LIMITS.maxBatchSize, DEFAULT_SMTP_CONFIG.batchSize),
    batchDelayMs: clamp(input?.batchDelayMs, SMTP_LIMITS.minBatchDelayMs, SMTP_LIMITS.maxBatchDelayMs, DEFAULT_SMTP_CONFIG.batchDelayMs),
    perDomainDelayMs: clamp(input?.perDomainDelayMs, SMTP_LIMITS.minPerDomainDelayMs, SMTP_LIMITS.maxPerDomainDelayMs, DEFAULT_SMTP_CONFIG.perDomainDelayMs),
    perDomainLimit: clamp(input?.perDomainLimit, SMTP_LIMITS.minPerDomainLimit, SMTP_LIMITS.maxPerDomainLimit, DEFAULT_SMTP_CONFIG.perDomainLimit),
    catchAllProbe: input?.catchAllProbe !== false,
    escalateOnBlocks: input?.escalateOnBlocks !== false,
  };
}

export interface SmtpReply {
  code: number;
  lines: string[];
}

export interface SmtpSessionResult {
  status: SmtpStatus;
  code: number | null;
  host: string | null;
  latencyMs: number;
  detail: string;
  catchAll: boolean;
  blocked: boolean;
}

const replyText = (reply: SmtpReply | null): string => (reply ? reply.lines.join(" ").slice(0, 200) : "");

/** Reads one full SMTP reply (handles multi-line `250-...` continuations). */
function createReader(socket: net.Socket, timeoutMs: number) {
  let buffer = "";
  let waiter: (() => void) | null = null;
  let error: Error | null = null;
  let closed = false;

  const flush = () => {
    if (waiter) {
      const resume = waiter;
      waiter = null;
      resume();
    }
  };

  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    flush();
  });
  socket.on("error", (err) => {
    error = err;
    closed = true;
    flush();
  });
  socket.on("close", () => {
    closed = true;
    flush();
  });

  async function nextReply(): Promise<SmtpReply | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const lines = buffer.split(/\r?\n/);
      let consumed = 0;
      for (let index = 0; index < lines.length - 1; index += 1) {
        const line = lines[index];
        consumed += line.length + 2;
        const match = /^(\d{3})([ -]?)(.*)$/.exec(line);
        if (!match) continue;
        const code = Number(match[1]);
        const continuation = match[2] === "-";
        if (continuation) {
          // accumulate until the final line of this reply arrives
          let j = index + 1;
          const collected = [line];
          let finished = false;
          while (j < lines.length - 1) {
            const candidate = lines[j];
            collected.push(candidate);
            consumed += candidate.length + 2;
            const next = /^(\d{3})([ -]?)/.exec(candidate);
            j += 1;
            if (next && Number(next[1]) === code && next[2] !== "-") {
              finished = true;
              break;
            }
          }
          if (!finished) continue;
          buffer = buffer.slice(consumed);
          return { code, lines: collected };
        }
        buffer = buffer.slice(consumed);
        return { code, lines: [line] };
      }
      if (error) throw error;
      if (closed) return null;
      if (Date.now() > deadline) throw new Error(`SMTP read timeout after ${timeoutMs} ms`);
      await new Promise<void>((resolve) => {
        waiter = resolve;
        const timer = setTimeout(() => {
          waiter = null;
          resolve();
        }, Math.max(250, deadline - Date.now()));
        socket.once("close", () => clearTimeout(timer));
      });
      if (error) throw error;
    }
  }

  return { nextReply };
}

function classifyError(error: NodeJS.ErrnoException, port: number): { status: SmtpStatus; detail: string; blocked: boolean } {
  const code = error.code ?? "";
  if (code === "ETIMEDOUT" || code === "ECONNREFUSED" || code === "EHOSTUNREACH" || code === "ENETUNREACH") {
    return {
      status: "unreachable",
      detail:
        code === "ECONNREFUSED"
          ? `Connection refused on port ${port} (the mail server does not accept direct SMTP from this IP).`
          : `Could not open port ${port} from this server (${code}). Most likely outbound port ${port} is blocked by your ISP, router, firewall or cloud provider.`,
      blocked: true,
    };
  }
  if (code === "EACCES" || code === "EPERM") {
    return { status: "unreachable", detail: `Permission denied opening port ${port} (${code}).`, blocked: true };
  }
  if (/timeout/i.test(error.message)) {
    return { status: "timeout", detail: error.message, blocked: true };
  }
  return { status: "unreachable", detail: `${code || "Network error"}: ${error.message}`, blocked: true };
}

interface SessionOptions {
  email: string;
  host: string;
  config: SmtpConfig;
}

async function smtpSession({ email, host, config }: SessionOptions): Promise<SmtpSessionResult> {
  const started = Date.now();
  const socket = net.createConnection({ host, port: config.port });
  socket.setNoDelay(true);

  const waitForConnect = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(Object.assign(new Error(`Connect timeout after ${config.connectTimeoutMs} ms`), { code: "ETIMEDOUT" }));
    }, config.connectTimeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

  try {
    await waitForConnect;
  } catch (error) {
    socket.destroy();
    const classified = classifyError(error as NodeJS.ErrnoException, config.port);
    return {
      status: classified.status,
      code: null,
      host,
      latencyMs: Date.now() - started,
      detail: classified.detail,
      catchAll: false,
      blocked: classified.blocked,
    };
  }

  const reader = createReader(socket, config.commandTimeoutMs);
  const send = (line: string) => socket.write(`${line}\r\n`);
  const quit = () => {
    try {
      send("QUIT");
    } catch {
      /* ignore */
    }
    socket.destroy();
  };

  try {
    const greeting = await reader.nextReply();
    if (!greeting) {
      quit();
      return { status: "unreachable", code: null, host, latencyMs: Date.now() - started, detail: "Server closed the connection before greeting.", catchAll: false, blocked: true };
    }
    if (greeting.code === 421) {
      quit();
      return {
        status: "blocked",
        code: 421,
        host,
        latencyMs: Date.now() - started,
        detail: `Server refused the session with 421: ${replyText(greeting)} (often an IP reputation / Spamhaus policy block).`,
        catchAll: false,
        blocked: true,
      };
    }
    if (greeting.code !== 220) {
      quit();
      return { status: "unreachable", code: greeting.code, host, latencyMs: Date.now() - started, detail: `Unexpected greeting: ${replyText(greeting)}`, catchAll: false, blocked: true };
    }

    send(`EHLO ${config.helo}`);
    let ehlo = await reader.nextReply();
    if (ehlo && ehlo.code >= 500) {
      send(`HELO ${config.helo}`);
      ehlo = await reader.nextReply();
    }
    if (!ehlo || ehlo.code !== 250) {
      quit();
      return {
        status: ehlo?.code === 421 ? "blocked" : "unreachable",
        code: ehlo?.code ?? null,
        host,
        latencyMs: Date.now() - started,
        detail: `EHLO/HELO rejected: ${replyText(ehlo) || "no response"}`,
        catchAll: false,
        blocked: ehlo?.code === 421,
      };
    }

    send(`MAIL FROM:<${config.mailFrom}>`);
    const mailFrom = await reader.nextReply();
    if (!mailFrom || (mailFrom.code !== 250 && mailFrom.code !== 251)) {
      quit();
      const blocked = mailFrom?.code === 421 || /spamhaus|blocked|blacklist|policy/i.test(replyText(mailFrom ?? null));
      return {
        status: blocked ? "blocked" : "unreachable",
        code: mailFrom?.code ?? null,
        host,
        latencyMs: Date.now() - started,
        detail: `MAIL FROM rejected: ${replyText(mailFrom) || "no response"}${config.mailFrom.includes("example.com") ? " — set a real MAIL FROM address on a domain you control." : ""}`,
        catchAll: false,
        blocked,
      };
    }

    send(`RCPT TO:<${email}>`);
    const rcpt = await reader.nextReply();
    const latencyMs = Date.now() - started;
    if (!rcpt) {
      quit();
      return { status: "timeout", code: null, host, latencyMs, detail: "Server closed the connection without answering RCPT TO.", catchAll: false, blocked: false };
    }

    quit();

    if ([250, 251, 252].includes(rcpt.code)) {
      return { status: "accepted", code: rcpt.code, host, latencyMs, detail: `Mailbox accepted (${rcpt.code}): ${replyText(rcpt)}`, catchAll: false, blocked: false };
    }
    if ([450, 451, 452, 455].includes(rcpt.code)) {
      return { status: "greylisted", code: rcpt.code, host, latencyMs, detail: `Temporarily rejected (${rcpt.code}) — greylisting or rate limiting: ${replyText(rcpt)}`, catchAll: false, blocked: false };
    }
    if (rcpt.code === 421) {
      return { status: "blocked", code: 421, host, latencyMs, detail: `Session blocked (421): ${replyText(rcpt)} — likely IP reputation filtering.`, catchAll: false, blocked: true };
    }
    if (rcpt.code >= 500) {
      return { status: "rejected", code: rcpt.code, host, latencyMs, detail: `Mailbox rejected (${rcpt.code}): ${replyText(rcpt)}`, catchAll: false, blocked: false };
    }
    return { status: "unknown", code: rcpt.code, host, latencyMs, detail: `Unexpected reply ${rcpt.code}: ${replyText(rcpt)}`, catchAll: false, blocked: false };
  } catch (error) {
    socket.destroy();
    const classified = classifyError(error as NodeJS.ErrnoException, config.port);
    return {
      status: classified.status,
      code: null,
      host,
      latencyMs: Date.now() - started,
      detail: classified.detail,
      catchAll: false,
      blocked: classified.blocked,
    };
  }
}

function randomLocalPart(): string {
  return `zz-${Math.random().toString(36).slice(2, 12)}`;
}

export interface VerifyOptions {
  email: string;
  mxHosts: string[];
  config: SmtpConfig;
  /** Cached catch-all decisions per domain for this run. */
  catchAllDomains: string[];
}

/**
 * Verifies a single mailbox using an SMTP RCPT TO probe against the domain's MX
 * hosts. Optionally confirms catch-all domains with a random mailbox.
 */
export async function verifySmtpMailbox({
  email,
  mxHosts,
  config,
  catchAllDomains,
}: VerifyOptions): Promise<SmtpSessionResult> {
  const domain = email.split("@").pop() ?? "";
  if (mxHosts.length === 0) {
    return { status: "unreachable", code: null, host: null, latencyMs: 0, detail: "Domain publishes no MX records — SMTP verification is impossible.", catchAll: false, blocked: false };
  }

  if (catchAllDomains.includes(domain)) {
    return {
      status: "catch_all",
      code: null,
      host: null,
      latencyMs: 0,
      detail: "Domain is catch-all (a random mailbox was accepted in this run) — deliverability cannot be confirmed.",
      catchAll: true,
      blocked: false,
    };
  }

  let last: SmtpSessionResult | null = null;
  for (const host of mxHosts.slice(0, 3)) {
    const result = await smtpSession({ email, host, config });
    last = result;
    if (result.status === "accepted") {
      if (!config.catchAllProbe) return result;
      const probeAddress = `${randomLocalPart()}@${domain}`;
      const probe = await smtpSession({ email: probeAddress, host, config });
      if (probe.status === "accepted") {
        return { ...result, status: "catch_all", catchAll: true, detail: "Accept-all domain: a random mailbox was also accepted, so this result is not conclusive." };
      }
      return result;
    }
    // Try the next MX only when this host could not give a verdict.
    if (result.status === "rejected" || result.status === "greylisted" || result.status === "blocked") return result;
  }

  return last ?? { status: "unknown", code: null, host: null, latencyMs: 0, detail: "No MX host could be reached.", catchAll: false, blocked: false };
}

export interface Port25ProbeResult {
  ok: boolean;
  host: string;
  port: number;
  latencyMs: number;
  banner: string | null;
  status: SmtpStatus;
  message: string;
  guidance: string[];
  checkedAt: string;
  serverHost: string;
  publicIp: string | null;
  ptr: string | null;
  blocklist: { listed: boolean | null; detail: string; zone: string } | null;
  ptrMatchesHelo: boolean | null;
}

/** Best-effort public IP for this server (used for rDNS/blocklist guidance). */
async function findPublicIp(): Promise<string | null> {
  const endpoints = ["https://api.ipify.org", "https://ifconfig.me/ip", "https://icanhazip.com"];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { cache: "no-store", signal: AbortSignal.timeout(4000) });
      if (!res.ok) continue;
      const text = (await res.text()).trim();
      const match = /^(\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{6,})$/i.exec(text);
      if (match) return match[1];
    } catch {
      /* try the next provider */
    }
  }
  return null;
}

/** Tests whether this machine can open outbound SMTP (port 25) and hold a session. */
export async function probePort25(input?: { host?: string; port?: number }): Promise<Port25ProbeResult> {
  const host = input?.host?.trim() || "gmail-smtp-in.l.google.com";
  const port = Math.min(65_535, Math.max(1, Math.trunc(input?.port ?? 25)));
  const config = normalizeSmtpConfig({ port, helo: os.hostname().slice(0, 60) || DEFAULT_SMTP_CONFIG.helo });
  const started = Date.now();
  const serverHost = os.hostname();

  const session = await smtpSession({ email: "port25-probe@example.com", host, config });
  const banner = session.host ? session.detail : null;
  const latencyMs = Date.now() - started;

  const publicIp = await findPublicIp();
  const [blocklist, ptr] = await Promise.all([
    publicIp ? lookupSpamhaus(publicIp) : Promise.resolve(null),
    publicIp ? lookupPtr(publicIp) : Promise.resolve(null),
  ]);
  const heloLabel = config.helo.toLowerCase().split(".")[0];
  const ptrLabel = ptr ? ptr.toLowerCase().split(".")[0] : null;
  const ptrMatchesHelo = ptrLabel ? ptrLabel === heloLabel : null;
  const reputation = { publicIp, ptr, blocklist, ptrMatchesHelo };

  if (session.status === "rejected" || session.status === "accepted" || session.status === "catch_all") {
    return {
      ok: true,
      host,
      port,
      latencyMs,
      banner,
      status: session.status,
      message: `Outbound port ${port} works. ${session.detail}`,
      guidance: [
        "Keep concurrency at 1–2 and leave the batch delays enabled — aggressive probing gets your IP blocked.",
        "Use a real MAIL FROM address on a domain you own with SPF configured.",
      ],
      checkedAt: new Date().toISOString(),
      serverHost,
      ...reputation,
    };
  }

  if (session.status === "greylisted") {
    return {
      ok: true,
      host,
      port,
      latencyMs,
      banner,
      status: session.status,
      message: `Port ${port} is open; the remote server greylisted the probe. ${session.detail}`,
      guidance: ["Port 25 works — greylisting is normal and usually clears after a few minutes."],
      checkedAt: new Date().toISOString(),
      serverHost,
      ...reputation,
    };
  }

  const guidance: string[] = [];
  if (port === 25) {
    guidance.push(
      "Outbound port 25 is commonly blocked on home/office ISPs and by cloud providers (Vercel, AWS, GCP, Azure).",
      "Run the checker on a VPS with port 25 open (e.g. Hetzner, OVH, Contabo) for real results.",
      "Windows: allow the app through Windows Defender Firewall; test with `Test-NetConnection gmail-smtp-in.l.google.com -Port 25`.",
      "Linux: check the provider firewall and `nc -vz gmail-smtp-in.l.google.com 25`.",
      "If your ISP blocks 25, you cannot fix it from the app — use a provider API mode instead.",
    );
  } else {
    guidance.push(`Could not run an SMTP session on port ${port}. Check the host/port and your firewall.`);
  }
  if (/spamhaus|blocklist|blacklist|policy|reputation/i.test(session.detail)) {
    guidance.push("The remote server mentioned a blocklist/policy — your public IP may be listed. Request removal, or route through a clean VPS.");
  }

  if (blocklist?.listed === true) {
    guidance.unshift("Your public IP is blocklisted — mail servers will refuse probes. Request removal (check.spamhaus.org) or move to a clean IP.");
  }

  return {
    ok: false,
    host,
    port,
    latencyMs,
    banner,
    status: session.status,
    message: session.detail,
    guidance,
    checkedAt: new Date().toISOString(),
    serverHost,
    ...reputation,
  };
}

/** Resolves up to three MX hosts for SMTP probing (cached per job by the engine). */
export async function resolveSmtpTargets(domain: string): Promise<string[]> {
  const records = await resolveMxHosts(domain);
  return records.slice(0, 3).map((record) => record.host);
}

export function smtpStatusLabel(status: SmtpStatus): string {
  switch (status) {
    case "accepted":
      return "Mailbox exists";
    case "rejected":
      return "Mailbox rejected";
    case "catch_all":
      return "Catch-all";
    case "greylisted":
      return "Greylisted";
    case "blocked":
      return "IP blocked";
    case "unreachable":
      return "Port 25 blocked";
    case "timeout":
      return "Timeout";
    case "unknown":
      return "Inconclusive";
    case "skipped":
      return "Skipped";
    default:
      return status;
  }
}
