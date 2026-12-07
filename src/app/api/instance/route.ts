export const dynamic = "force-dynamic";

/**
 * Small runtime descriptor: which deployment answered, which Node version, how
 * long it has been up and which verification modes exist. Useful after a Vercel
 * deploy or to confirm a custom domain is serving the app.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  // Behind a proxy/CDN `request.url` exposes the internal bind address (0.0.0.0),
  // so prefer the forwarded headers the platform sets.
  const first = (value: string | null) => value?.split(",")[0]?.trim() || "";
  const host = first(request.headers.get("x-forwarded-host")) || first(request.headers.get("host")) || url.host;
  const protocol =
    first(request.headers.get("x-forwarded-proto")) ||
    (host.startsWith("localhost") || host.startsWith("127.") || host.startsWith("0.0.0.0") ? "http" : "https");
  const origin = host && host !== "0.0.0.0" ? `${protocol}://${host}` : `${url.protocol}//${url.host}`;
  const commit =
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ??
    process.env.GIT_COMMIT?.slice(0, 7) ??
    null;

  return Response.json(
    {
      ok: true,
      name: "Mail Checker",
      origin,
      protocol,
      appPath: "/",
      environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
      host,
      node: process.version,
      commit,
      uptimeSeconds: Math.round(process.uptime()),
      modes: ["dns", "api", "smtp"],
      checkedAt: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
