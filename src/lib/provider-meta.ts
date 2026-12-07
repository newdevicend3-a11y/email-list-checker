export type ProviderId =
  | "bouncezero"
  | "quickemailverification"
  | "zerobounce"
  | "emailable"
  | "hunter"
  | "abstract"
  | "kickbox"
  | "mailboxlayer"
  | "debounce"
  | "custom";

export interface ProviderMeta {
  id: ProviderId;
  name: string;
  keyLabel: string;
  blurb: string;
  docsUrl: string;
  notes: string[];
  /** Shows verify/validate URL template inputs in the UI. */
  needsConfig?: boolean;
  /** True when a free endpoint can validate the key without spending credits. */
  freeValidation?: boolean;
}

export const PROVIDERS: ProviderMeta[] = [
  {
    id: "bouncezero",
    name: "BounceZero",
    keyLabel: "API key (bz_live_…)",
    blurb: "POST /api/v1/verify with an X-API-Key header. Returns classification, score and risk level.",
    docsUrl: "https://bouncezero.io/docs",
    notes: [
      "Fixed: the old build posted to app.bouncezero.io/api/v1/verify/single with a Bearer token. The documented endpoint is api.bouncezero.io/api/v1/verify authenticated with X-API-Key.",
      "Validation sends one real test verification, so it consumes a credit.",
    ],
  },
  {
    id: "quickemailverification",
    name: "QuickEmailVerification",
    keyLabel: "API key",
    blurb: "GET /v1/verify with result, reason and safe_to_send fields.",
    docsUrl: "https://docs.quickemailverification.com/email-verification-api/verify-an-email-address",
    notes: [
      "Fixed: this API reports failures inside a JSON body with HTTP 200 (success: \"false\"), which the old build treated as success.",
      "Key validation uses the free /v1/verify/sandbox endpoint, so no credits are spent.",
    ],
    freeValidation: true,
  },
  {
    id: "zerobounce",
    name: "ZeroBounce",
    keyLabel: "API key",
    blurb: "v2/validate endpoint with status, sub-status and free/did-you-mean hints.",
    docsUrl: "https://www.zerobounce.net/docs/",
    notes: [
      "Key validation calls /v2/getcredits and reports the remaining credit balance.",
      "ZeroBounce returns HTTP 200 for invalid keys with an `error` field — the proxy now reads it.",
    ],
  },
  {
    id: "emailable",
    name: "Emailable",
    keyLabel: "API key",
    blurb: "v1/verify endpoint with deliverable / risky / undeliverable states.",
    docsUrl: "https://app.emailable.com/docs",
    notes: ["Key validation uses the free account endpoint when available, otherwise one test verification."],
  },
  {
    id: "hunter",
    name: "Hunter Email Verifier",
    keyLabel: "API key",
    blurb: "v2/email-verifier with confidence score and accept-all detection.",
    docsUrl: "https://hunter.io/api-documentation",
    notes: ["Key validation calls /v2/account, which is free."],
  },
  {
    id: "abstract",
    name: "Abstract API",
    keyLabel: "API key",
    blurb: "Email validation with deliverability and quality score.",
    docsUrl: "https://www.abstractapi.com/api/email-verification-validation-api",
    notes: ["Validation performs one test request (uses quota)."],
  },
  {
    id: "kickbox",
    name: "Kickbox",
    keyLabel: "API key",
    blurb: "v2/verify with sendex score and disposable/role flags.",
    docsUrl: "https://docs.kickbox.com/docs",
    notes: ["The proxy reads Kickbox's 200-with-error bodies and maps 401/402/429 cleanly."],
  },
  {
    id: "mailboxlayer",
    name: "Mailboxlayer (apilayer)",
    keyLabel: "Access key",
    blurb: "apilayer check endpoint with SMTP check and score.",
    docsUrl: "https://mailboxlayer.com/documentation",
    notes: ["SMTP probing is requested with smtp=1 where your plan allows it."],
  },
  {
    id: "debounce",
    name: "DeBounce",
    keyLabel: "API key",
    blurb: "v1 verification with Safe to Send / Risky / Invalid results.",
    docsUrl: "https://debounce.io/api/",
    notes: ["Balance validation uses action=balance, which does not consume credits."],
  },
  {
    id: "custom",
    name: "Custom (URL template)",
    keyLabel: "API key / token",
    blurb: "Point the server at any JSON endpoint with {email} and {key} placeholders.",
    docsUrl: "",
    notes: [
      "Requests run server-side, so browser CORS no longer blocks them.",
      "Responses are auto-interpreted from common status fields; the raw JSON is kept for debugging.",
    ],
    needsConfig: true,
  },
];

export const PROVIDER_IDS = PROVIDERS.map((provider) => provider.id);

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as string[]).includes(value);
}

export function providerMeta(id: string): ProviderMeta {
  return PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0];
}
