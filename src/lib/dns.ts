import type { DmarcStatus, DnsStatus, SpfStatus } from "@/lib/types";

interface DohAnswer {
  name: string;
  type: number;
  TTL: number;
  data: string;
}

interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
  Authority?: unknown[];
}

const DOH_ENDPOINTS = [
  { name: "Cloudflare", url: (n: string, t: string) => `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(n)}&type=${t}` },
  { name: "Google", url: (n: string, t: string) => `https://dns.google/resolve?name=${encodeURIComponent(n)}&type=${t}` },
];

export interface DomainIntel {
  dnsStatus: DnsStatus;
  dnsDetail: string;
  mxHosts: string[];
  spfStatus: SpfStatus;
  spfDetail: string;
  dmarcStatus: DmarcStatus;
  dmarcDetail: string;
  resolver: string;
  error?: string;
}

const textOf = (body: unknown, key: string): string | null => {
  if (body && typeof body === "object" && key in body) {
    const value = (body as Record<string, unknown>)[key];
    if (typeof value === "string") return value;
  }
  return null;
};

async function dohLookup(name: string, type: string): Promise<{ data: DohResponse; resolver: string }> {
  let lastError = "DNS lookup failed";
  for (const endpoint of DOH_ENDPOINTS) {
    try {
      const res = await fetch(endpoint.url(name, type), {
        headers: { accept: "application/dns-json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        lastError = `${endpoint.name} DoH returned HTTP ${res.status}`;
        continue;
      }
      const body = (await res.json()) as DohResponse;
      return { data: body, resolver: endpoint.name };
    } catch (error) {
      lastError = `${endpoint.name} DoH unreachable (${(error as Error).message})`;
    }
  }
  throw new Error(lastError);
}

const unquote = (value: string): string => value.replace(/"\s*"/g, "").replace(/^"|"$/g, "");

function evaluateSpf(records: string[]): { status: SpfStatus; detail: string } {
  const spf = records.filter((record) => /^v=spf1(\s|$)/i.test(record.trim()));
  if (spf.length === 0) return { status: "missing", detail: "No SPF record published" };
  if (spf.length > 1) return { status: "multiple", detail: `${spf.length} SPF records found — receivers will permerror` };
  const record = spf[0].trim();
  const all = /(?:^|\s)([-~+?])all(?:\s|$)/i.exec(record);
  const qualifier = all?.[1] ?? "";
  const map: Record<string, { status: SpfStatus; label: string }> = {
    "-": { status: "strict", label: "hard fail (-all)" },
    "~": { status: "soft", label: "soft fail (~all)" },
    "?": { status: "neutral", label: "neutral (?all)" },
    "+": { status: "permissive", label: "permissive (+all)" },
  };
  const info = map[qualifier];
  if (!info) return { status: "neutral", detail: truncate(record) };
  return { status: info.status, detail: `${info.label} · ${truncate(record)}` };
}

function evaluateDmarc(records: string[]): { status: DmarcStatus; detail: string } {
  const dmarc = records.filter((record) => /^v=DMARC1/i.test(record.trim()));
  if (dmarc.length === 0) return { status: "missing", detail: "No DMARC record published" };
  const record = dmarc[0].trim();
  const policy = /\bp\s*=\s*(none|quarantine|reject)/i.exec(record)?.[1]?.toLowerCase();
  if (!policy) return { status: "none", detail: truncate(record) };
  return {
    status: policy as DmarcStatus,
    detail: `p=${policy} · ${truncate(record)}`,
  };
}

const truncate = (value: string, max = 140): string =>
  value.length > max ? `${value.slice(0, max)}…` : value;

/**
 * Resolves mail-relevant DNS for a domain using DNS-over-HTTPS. Runs server-side
 * so the browser never hits CORS or DNS rebinding restrictions.
 */
export async function resolveDomain(domain: string): Promise<DomainIntel> {
  const intel: DomainIntel = {
    dnsStatus: "error",
    dnsDetail: "",
    mxHosts: [],
    spfStatus: "error",
    spfDetail: "",
    dmarcStatus: "error",
    dmarcDetail: "",
    resolver: "",
  };

  let resolver = "";
  try {
    const mx = await dohLookup(domain, "MX");
    resolver = mx.resolver;
    const answers = mx.data.Answer ?? [];

    if (mx.data.Status === 3) {
      return {
        ...intel,
        resolver,
        dnsStatus: "none",
        dnsDetail: "Domain does not exist (NXDOMAIN)",
        spfStatus: "missing",
        spfDetail: "No domain to publish SPF on",
        dmarcStatus: "missing",
        dmarcDetail: "No domain to publish DMARC on",
      };
    }

    const mxHosts = answers
      .filter((answer) => answer.type === 15)
      .map((answer) => answer.data.split(/\s+/).slice(1).join(" ").replace(/\.$/, ""))
      .filter(Boolean)
      .sort();
    intel.mxHosts = mxHosts;

    if (mxHosts.length > 0) {
      intel.dnsStatus = "mx";
      intel.dnsDetail = `${mxHosts.length} MX record${mxHosts.length === 1 ? "" : "s"}: ${mxHosts.slice(0, 2).join(", ")}${mxHosts.length > 2 ? "…" : ""}`;
    } else {
      const [a, aaaa] = await Promise.allSettled([dohLookup(domain, "A"), dohLookup(domain, "AAAA")]);
      const hasA = a.status === "fulfilled" && (a.value.data.Answer ?? []).some((x) => x.type === 1);
      const hasAAAA = aaaa.status === "fulfilled" && (aaaa.value.data.Answer ?? []).some((x) => x.type === 28);
      if (hasA || hasAAAA) {
        intel.dnsStatus = "a";
        intel.dnsDetail = "No MX record — mail falls back to the A/AAAA record";
      } else {
        intel.dnsStatus = "none";
        intel.dnsDetail = "No MX, A or AAAA records — mail cannot be delivered";
      }
    }

    const [txt, dmarcTxt] = await Promise.allSettled([
      dohLookup(domain, "TXT"),
      dohLookup(`_dmarc.${domain}`, "TXT"),
    ]);

    if (txt.status === "fulfilled") {
      const records = (txt.value.data.Answer ?? []).filter((x) => x.type === 16).map((x) => unquote(x.data));
      const spf = evaluateSpf(records);
      intel.spfStatus = spf.status;
      intel.spfDetail = spf.detail;
      if (!resolver) resolver = txt.value.resolver;
    } else {
      intel.spfStatus = "error";
      intel.spfDetail = txt.reason instanceof Error ? txt.reason.message : "TXT lookup failed";
    }

    if (dmarcTxt.status === "fulfilled") {
      const records = (dmarcTxt.value.data.Answer ?? []).filter((x) => x.type === 16).map((x) => unquote(x.data));
      const dmarc = evaluateDmarc(records);
      intel.dmarcStatus = dmarc.status;
      intel.dmarcDetail = dmarc.detail;
    } else {
      intel.dmarcStatus = "error";
      intel.dmarcDetail = dmarcTxt.reason instanceof Error ? dmarcTxt.reason.message : "DMARC lookup failed";
    }

    intel.resolver = resolver;
    return intel;
  } catch (error) {
    const message = error instanceof Error ? error.message : "DNS lookup failed";
    return {
      ...intel,
      resolver,
      dnsStatus: "error",
      dnsDetail: message,
      spfStatus: "error",
      spfDetail: message,
      dmarcStatus: "error",
      dmarcDetail: message,
      error: message,
    };
  }
}

export interface MxRecord {
  host: string;
  priority: number;
}

/** MX hosts sorted by priority (used by the SMTP/port-25 verifier). */
export async function resolveMxHosts(domain: string): Promise<MxRecord[]> {
  try {
    const { data } = await dohLookup(domain, "MX");
    return (data.Answer ?? [])
      .filter((answer) => answer.type === 15)
      .map((answer) => {
        const [priority, ...rest] = answer.data.split(/\s+/);
        return { priority: Number(priority) || 0, host: rest.join(" ").replace(/\.$/, "") };
      })
      .filter((record) => Boolean(record.host))
      .sort((a, b) => a.priority - b.priority);
  } catch {
    return [];
  }
}

/** Reverse DNS (PTR) for an IPv4/IPv6 address, best effort. */
export async function lookupPtr(ip: string): Promise<string | null> {
  const name = ip.includes(":")
    ? `${ip.replace(/:/g, "").split("").reverse().join(".")}.ip6.arpa`
    : `${ip.split(".").reverse().join(".")}.in-addr.arpa`;
  try {
    const { data } = await dohLookup(name, "PTR");
    const answer = (data.Answer ?? []).find((entry) => entry.type === 12);
    return answer ? unquote(answer.data).replace(/\.$/, "") : null;
  } catch {
    return null;
  }
}

/**
 * Best-effort DNSBL lookup (Spamhaus ZEN) for an IPv4 address.
 * Public resolvers are sometimes refused by Spamhaus; that is reported as unknown.
 */
export async function lookupSpamhaus(ip: string): Promise<{ listed: boolean | null; detail: string; zone: string }> {
  if (ip.includes(":")) {
    return { listed: null, detail: "IPv6 addresses are not checked here — look the address up manually.", zone: "zen.spamhaus.org" };
  }
  const query = `${ip.split(".").reverse().join(".")}.zen.spamhaus.org`;
  try {
    const { data } = await dohLookup(query, "A");
    const answers = (data.Answer ?? []).filter((entry) => entry.type === 1).map((entry) => entry.data);
    if (answers.length === 0) {
      return { listed: false, detail: "Not listed on Spamhaus ZEN.", zone: "zen.spamhaus.org" };
    }
    const codes = answers.join(", ");
    if (/127\.255\.255\.(254|252|255)/.test(codes)) {
      return {
        listed: null,
        detail: "Spamhaus refused the lookup from this DNS resolver. Check the IP manually at check.spamhaus.org.",
        zone: "zen.spamhaus.org",
      };
    }
    const zoneMap: Record<string, string> = {
      "127.0.0.2": "SBL (spam source)",
      "127.0.0.3": "SBL CSS",
      "127.0.0.4": "XBL (exploited machine)",
      "127.0.0.9": "SBL DROP",
      "127.0.0.10": "PBL (provider list — residential/dynamic IP)",
      "127.0.0.11": "PBL (provider list — dynamic IP)",
    };
    const reason = answers.map((code) => zoneMap[code] ?? `listed (${code})`).join(", ");
    return { listed: true, detail: `Listed on Spamhaus: ${reason}. Request removal before probing.`, zone: "zen.spamhaus.org" };
  } catch {
    return { listed: null, detail: "Blocklist check unavailable (DNS lookup failed).", zone: "zen.spamhaus.org" };
  }
}

export { textOf };
