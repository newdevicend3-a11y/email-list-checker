import type { Category, EmailFlag, EmailResult, Mode } from "@/lib/types";

export const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com", "10minutemail.net", "20minutemail.com", "33mail.com", "airmail.cc",
  "anonaddy.com", "anonymmail.net", "armyspy.com", "burnermail.io", "cuvox.de", "dayrep.com",
  "discard.email", "discardmail.com", "dispostable.com", "dropmail.me", "einrot.com",
  "emailondeck.com", "fakeinbox.com", "fakemail.net", "getairmail.com", "getnada.com",
  "gmxmail.top", "guerrillamail.com", "guerrillamail.net", "guerrillamail.org",
  "harakirimail.com", "inboxbear.com", "incognitomail.org", "jetable.org", "jourrapide.com",
  "mailcatch.com", "maildrop.cc", "mailforspam.com", "mailinator.com", "mailnesia.com",
  "mailnull.com", "mailsac.com", "meltmail.com", "mintemail.com", "moakt.cc", "mytemp.email",
  "nada.email", "nowmymail.com", "owlpic.com", "pokemail.net", "rhyta.com", "sharklasers.com",
  "spam4.me", "spambog.com", "spambox.us", "spamgourmet.com", "superrito.com", "temp-mail.io",
  "temp-mail.org", "tempmail.com", "tempmail.net", "tempmailaddress.com", "tempr.email",
  "throwawaymail.com", "trashmail.com", "trashmail.net", "yopmail.com", "yopmail.net",
  "zoemail.net", "mail.tm", "tempinbox.com", "mohmal.com", "email-temp.com", "tempmailo.com",
  "luxusmail.org", "tmail.ws", "1secmail.com",
]);

export const FREE_PROVIDERS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "ymail.com", "icloud.com", "me.com",
  "mac.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net", "mail.com",
  "zoho.com", "yandex.com", "yandex.ru", "fastmail.com", "tutanota.com", "hey.com", "pm.me",
  "qq.com", "163.com", "126.com",
]);

export const ROLE_PREFIXES = new Set([
  "admin", "administrator", "info", "information", "support", "help", "helpdesk", "sales",
  "contact", "hello", "office", "team", "billing", "accounts", "accounting", "hr", "jobs",
  "careers", "press", "media", "marketing", "newsletter", "news", "noreply", "no-reply",
  "donotreply", "do-not-reply", "postmaster", "webmaster", "hostmaster", "abuse", "security",
  "privacy", "legal", "compliance", "service", "services", "enquiries", "enquiry", "orders",
  "customerservice", "customer-service", "feedback", "root", "mailer-daemon", "everyone",
  "marketing-team", "reception", "accounts-payable", "ap", "ar",
]);

export const TYPO_MAP: Record<string, string> = {
  "gmial.com": "gmail.com", "gmal.com": "gmail.com", "gamil.com": "gmail.com",
  "gnail.com": "gmail.com", "gmaill.com": "gmail.com", "gmail.co": "gmail.com",
  "gmail.con": "gmail.com", "gmai.com": "gmail.com", "gmail.cm": "gmail.com",
  "hotmal.com": "hotmail.com", "hotmial.com": "hotmail.com", "hotmail.co": "hotmail.com",
  "hotmail.con": "hotmail.com", "outlok.com": "outlook.com", "outllok.com": "outlook.com",
  "outlook.co": "outlook.com", "outlook.con": "outlook.com", "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com", "yahoo.co": "yahoo.com", "yahoo.con": "yahoo.com",
  "iclod.com": "icloud.com", "icoud.com": "icloud.com", "icloud.co": "icloud.com",
  "protonmai.com": "protonmail.com", "proton.me.co": "proton.me", "hotmial.co.uk": "hotmail.co.uk",
};

const DOMAIN_REFERENCE = [...FREE_PROVIDERS, ...Object.keys(TYPO_MAP)];

/** Split a paste / CSV body into candidate addresses. */
export function parseEmails(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split(/[\n\r]+/)) {
    const angled = [...line.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)].map((m) => m[1]);
    if (angled.length > 0) {
      out.push(...angled);
      continue;
    }
    for (const token of line.split(/[,;\t ]+/)) {
      const cleaned = token.trim().replace(/^["'`([{]+|[)"'`\]}.,]+$/g, "");
      if (cleaned && cleaned.includes("@")) out.push(cleaned);
    }
  }
  return out;
}

export interface SyntaxResult {
  ok: boolean;
  reasons: string[];
  local: string;
  domain: string;
}

export function validateSyntax(email: string): SyntaxResult {
  const reasons: string[] = [];
  const at = email.indexOf("@");
  if (email.length > 254) reasons.push("Address longer than 254 characters");
  if (at <= 0 || at !== email.lastIndexOf("@") || at === email.length - 1) {
    reasons.push(at <= 0 ? "Missing local part or @" : "Missing or multiple @ separators");
    return { ok: false, reasons, local: "", domain: "" };
  }
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();

  if (local.length > 64) reasons.push("Local part longer than 64 characters");
  if (local.startsWith(".") || local.endsWith(".")) reasons.push("Local part starts or ends with a dot");
  if (local.includes("..")) reasons.push("Local part contains consecutive dots");
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) reasons.push("Unsupported characters in local part");

  if (!domain.includes(".")) reasons.push("Domain is missing a dot / TLD");
  if (/^[.-]|[.-]$/.test(domain)) reasons.push("Domain starts or ends with a separator");
  if (domain.includes("..")) reasons.push("Domain contains consecutive dots");
  if (!/^[a-z0-9.-]+$/.test(domain)) reasons.push("Unsupported characters in domain");

  const labels = domain.split(".").filter(Boolean);
  const tld = labels.at(-1) ?? "";
  if (tld.length < 2) reasons.push("TLD is shorter than 2 characters");
  if (/^\d+$/.test(tld)) reasons.push("TLD cannot be numeric");
  for (const label of labels) {
    if (label.length > 63) reasons.push("Domain label longer than 63 characters");
    if (label.startsWith("-") || label.endsWith("-")) reasons.push("Domain label starts or ends with a hyphen");
  }

  return { ok: reasons.length === 0, reasons, local, domain };
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = temp;
    }
  }
  return dp[b.length];
}

/** Catches near-miss domains that are not in the static typo map. */
export function suggestDomain(domain: string): string | null {
  if (TYPO_MAP[domain]) return TYPO_MAP[domain];
  if (FREE_PROVIDERS.has(domain) || domain.length < 6) return null;
  let best: { domain: string; distance: number } | null = null;
  for (const candidate of DOMAIN_REFERENCE) {
    if (Math.abs(candidate.length - domain.length) > 1) continue;
    const distance = levenshtein(domain, candidate);
    if (distance === 1 && (!best || distance < best.distance)) best = { domain: candidate, distance };
  }
  return best?.domain ?? null;
}

export function duplicateCounts(emails: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const email of emails) {
    const key = email.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Local, non-network portion of a result. */
export function createBaseResult(
  email: string,
  rowIndex: number,
  counts: Map<string, number>,
  mode: Mode,
): EmailResult {
  const syntax = validateSyntax(email);
  const flags: EmailFlag[] = [];
  const notes: string[] = [];
  const suggestion = syntax.ok && syntax.domain ? suggestDomain(syntax.domain) : null;

  if ((counts.get(email.toLowerCase()) ?? 0) > 1) {
    flags.push("duplicate");
    notes.push("Duplicate address in this list");
  }

  if (!syntax.ok) {
    notes.push(...syntax.reasons);
  } else {
    if (ROLE_PREFIXES.has(syntax.local.toLowerCase())) {
      flags.push("role");
      notes.push("Role-based mailbox (lower engagement, higher complaint risk)");
    }
    if (DISPOSABLE_DOMAINS.has(syntax.domain)) {
      flags.push("disposable");
      notes.push("Disposable / temporary mailbox provider");
    }
    if (FREE_PROVIDERS.has(syntax.domain)) {
      flags.push("free");
      notes.push("Free consumer mailbox provider");
    }
    if (suggestion) {
      flags.push("typo");
      notes.push(`Possible typo: ${syntax.domain} → ${suggestion}`);
    }
  }

  return {
    rowIndex,
    email,
    local: syntax.local,
    domain: syntax.domain,
    syntaxOk: syntax.ok,
    syntaxReasons: syntax.reasons,
    dnsStatus: "skipped",
    dnsDetail: syntax.ok ? "" : "Skipped: invalid syntax",
    mxHosts: [],
    spfStatus: "skipped",
    spfDetail: syntax.ok ? "" : "Skipped: invalid syntax",
    dmarcStatus: "skipped",
    dmarcDetail: syntax.ok ? "" : "Skipped: invalid syntax",
    providerStatus: null,
    providerCategory: mode === "api" ? "skipped" : null,
    providerDetail: syntax.ok ? null : "Skipped: invalid syntax",
    providerKey: null,
    suggestion,
    flags,
    notes,
    apiRaw: undefined,
  };
}

/** Flags + detail derived from DNS/SPF/DMARC intel. */
export function applyDomainIntel(
  result: EmailResult,
  intel: {
    dnsStatus: EmailResult["dnsStatus"];
    dnsDetail: string;
    mxHosts: string[];
    spfStatus: EmailResult["spfStatus"];
    spfDetail: string;
    dmarcStatus: EmailResult["dmarcStatus"];
    dmarcDetail: string;
  },
): EmailResult {
  const flags = new Set<EmailFlag>(result.flags);
  if (intel.dnsStatus === "none") flags.add("no_mx");
  if (intel.spfStatus === "missing") flags.add("spf_missing");
  if (intel.dmarcStatus === "missing") flags.add("dmarc_missing");
  result.flags = [...flags];
  result.dnsStatus = intel.dnsStatus;
  result.dnsDetail = intel.dnsDetail;
  result.mxHosts = intel.mxHosts;
  result.spfStatus = intel.spfStatus;
  result.spfDetail = intel.spfDetail;
  result.dmarcStatus = intel.dmarcStatus;
  result.dmarcDetail = intel.dmarcDetail;
  return result;
}

/** Single bucketing used by filters, summary cards and CSV exports. */
export function bucketOf(result: EmailResult, mode: Mode): Category {
  if (mode === "smtp") {
    if (!result.syntaxOk) return "invalid";
    switch (result.smtpStatus) {
      case "accepted":
        return "deliverable";
      case "rejected":
        return "invalid";
      case "catch_all":
      case "greylisted":
        return "risky";
      case "blocked":
      case "unreachable":
      case "timeout":
        return "error";
      default:
        return result.flags.includes("disposable") ? "disposable" : "unknown";
    }
  }
  if (mode === "api") {
    if (!result.syntaxOk) return "invalid";
    const category = result.providerCategory ?? "unknown";
    if (category === "skipped") return "unknown";
    return category;
  }
  if (!result.syntaxOk) return "invalid";
  if (result.dnsStatus === "error") return "error";
  if (result.dnsStatus === "none") return "invalid";
  if (result.flags.includes("disposable")) return "disposable";
  if (result.flags.includes("typo") || result.flags.includes("role")) return "risky";
  if (result.dnsStatus === "mx" || result.dnsStatus === "a") return "deliverable";
  return "unknown";
}

export const DNS_STATUS_LABEL: Record<EmailResult["dnsStatus"], string> = {
  mx: "MX found",
  a: "A record only",
  none: "No mail server",
  error: "DNS error",
  skipped: "Skipped",
};

export const SPF_LABEL: Record<EmailResult["spfStatus"], string> = {
  strict: "SPF -all",
  soft: "SPF ~all",
  neutral: "SPF ?all",
  permissive: "SPF +all",
  multiple: "Multiple SPF",
  missing: "No SPF",
  error: "SPF error",
  skipped: "SPF —",
};

export const DMARC_LABEL: Record<EmailResult["dmarcStatus"], string> = {
  reject: "DMARC reject",
  quarantine: "DMARC quarantine",
  none: "DMARC p=none",
  missing: "No DMARC",
  error: "DMARC error",
  skipped: "DMARC —",
};

export function categoryTone(category: Category): "ok" | "warn" | "bad" | "neutral" | "info" {
  switch (category) {
    case "deliverable":
      return "ok";
    case "risky":
    case "disposable":
      return "warn";
    case "invalid":
    case "error":
      return "bad";
    case "skipped":
      return "neutral";
    default:
      return "info";
  }
}
