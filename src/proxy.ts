import { NextResponse, type NextRequest } from "next/server";

// Optimistic check only (cookie present or not). The real verification against the
// database happens in the Data Access Layer: src/lib/dal.ts.
const SESSION_COOKIE = "session";
const guestOnly = ["/login", "/register", "/forgot-password"];

// Paths that may be reached through a public tunnel (Cloudflare adds a `cf-ray` header that
// visitors can't remove). Everything else is local-only while a tunnel is running.
const TUNNEL_ALLOWED = ["/api/threads/callback", "/api/instagram/callback"];
const TUNNEL_ALLOWED_PREFIX = ["/api/public/media/", "/api/automations/hook/"]; // signed, expiring media links for Instagram/Threads

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (req.headers.has("cf-ray") && !TUNNEL_ALLOWED.includes(pathname) && !TUNNEL_ALLOWED_PREFIX.some((p) => pathname.startsWith(p))) {
    return new NextResponse("Not found", { status: 404 });
  }

  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);

  if (pathname.startsWith("/dashboard") && !hasSession) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }

  if (hasSession && guestOnly.includes(pathname)) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  return NextResponse.next();
}

export const config = {
  // Every request passes through the tunnel check; the session redirects only apply to the pages above.
  // Workflow DevKit's internal routes (/.well-known/workflow/*) must not go through the proxy.
  matcher: ["/((?!\.well-known/workflow/).*)"],
};
