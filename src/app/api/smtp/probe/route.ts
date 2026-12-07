import { probePort25, DEFAULT_SMTP_CONFIG } from "@/lib/smtp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Checks whether this machine can open outbound SMTP (port 25). The browser
 * cannot test this itself, so the probe runs server-side and returns guidance.
 */
export async function POST(request: Request) {
  let body: { host?: string; port?: number } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const port = Number(body.port ?? DEFAULT_SMTP_CONFIG.port);
  if (!Number.isFinite(port) || port < 1 || port > 65_535) {
    return Response.json({ error: "Choose a port between 1 and 65535." }, { status: 400 });
  }

  const result = await probePort25({ host: body.host, port });
  return Response.json({ probe: result }, { headers: { "cache-control": "no-store" } });
}
