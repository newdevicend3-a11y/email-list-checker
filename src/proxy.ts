import { NextResponse, type NextRequest } from "next/server";

/**
 * Optional single-password gate (Next.js 16 "proxy" convention, formerly
 * middleware). Does nothing unless APP_PASSWORD is set, so local development
 * stays frictionless while a public deployment can be locked down.
 *
 * Any username works; the password must match APP_PASSWORD.
 * Proxy always runs on the Node.js runtime in Next.js 16.
 */
export function proxy(request: NextRequest) {
  const password = process.env.APP_PASSWORD?.trim();
  if (!password) return NextResponse.next();
  if (request.nextUrl.pathname === "/api/health") return NextResponse.next();

  const header = request.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme?.toLowerCase() === "basic" && encoded) {
    try {
      const decoded = atob(encoded);
      const supplied = decoded.slice(decoded.indexOf(":") + 1);
      if (supplied === password) return NextResponse.next();
    } catch {
      /* fall through to the challenge below */
    }
  }

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: {
      "www-authenticate": 'Basic realm="Mail Checker", charset="UTF-8"',
      "cache-control": "no-store",
    },
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
