import { eq } from "drizzle-orm";
import { db } from "@/db";
import { providerKeys } from "@/db/schema";
import { isProviderId, providerMeta } from "@/lib/provider-meta";
import { diagnoseProvider, maskKey } from "@/lib/providers";
import type { DiagnosticResult, ProviderConfig } from "@/lib/types";

export const dynamic = "force-dynamic";

const redact = (value: unknown, secret: string): unknown => {
  if (!secret) return value;
  const json = JSON.stringify(value ?? null);
  return JSON.parse(json.replaceAll(secret, maskKey(secret)));
};

/**
 * Runs one real verification and returns the full HTTP trace so a failing
 * provider can be debugged without opening devtools.
 */
export async function POST(request: Request) {
  let body: {
    provider?: string;
    email?: string;
    key?: string;
    keyId?: string;
    config?: ProviderConfig;
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const provider = (body.provider ?? "").trim();
  const email = (body.email ?? "").trim() || "test@example.com";
  if (!isProviderId(provider)) return Response.json({ error: "Choose a valid provider." }, { status: 400 });
  if (!email.includes("@")) return Response.json({ error: "Enter a valid test address." }, { status: 400 });

  let secret = (body.key ?? "").trim();
  let keyLabel = "Pasted key";
  if (!secret && body.keyId) {
    const [row] = await db.select().from(providerKeys).where(eq(providerKeys.id, body.keyId)).limit(1);
    if (!row) return Response.json({ error: "Saved key not found." }, { status: 404 });
    secret = row.secret;
    keyLabel = row.label;
  }
  if (!secret) return Response.json({ error: "Pick a saved key or paste one to test." }, { status: 400 });

  const started = Date.now();
  const outcome = await diagnoseProvider(provider, secret, email, body.config ?? {});
  const durationMs = Date.now() - started;
  const lastTrace = outcome.trace.at(-1);

  const requestInfo = {
    method: lastTrace?.method ?? "GET",
    url: (lastTrace?.url ?? "").replaceAll(secret, maskKey(secret)),
    headers: lastTrace?.headers ?? {},
  };

  const result: DiagnosticResult = {
    ok: Boolean(outcome.verdict && outcome.verdict.category !== "error"),
    provider: providerMeta(provider).name,
    email,
    request: requestInfo,
    httpStatus: outcome.verdict?.httpStatus ?? outcome.error?.httpStatus ?? lastTrace?.status ?? null,
    durationMs,
    response: redact(
      outcome.verdict
        ? { attempts: outcome.trace.map((entry) => ({ status: entry.status, url: entry.url.replaceAll(secret, maskKey(secret)), body: entry.body })), verdict: outcome.verdict }
        : { attempts: outcome.trace.map((entry) => ({ status: entry.status, url: entry.url.replaceAll(secret, maskKey(secret)), body: entry.body })) },
      secret,
    ),
    ...(outcome.error
      ? { error: outcome.error.message, errorKind: outcome.error.kind }
      : outcome.verdict
        ? {
            outcome: {
              status: outcome.verdict.status,
              label: outcome.verdict.label,
              category: outcome.verdict.category,
              detail: outcome.verdict.detail,
            },
          }
        : {}),
  };

  if (!lastTrace && outcome.error) {
    result.request = { method: "GET", url: outcome.error.requestUrl?.replaceAll(secret, maskKey(secret)) ?? "", headers: {} };
  }

  return Response.json({ result, keyLabel });
}
