import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { generateToken, hashToken } from "@/lib/tokens";
import { threadsAuthorizeUrl, threadsConfig } from "@/lib/meta/threads";
import { appUrl } from "@/lib/meta/config";

// Starts the Threads login (separate from Facebook Login).
// The OAuth state is stored server-side (not in a cookie) so Threads can return through a different
// host than the one the user is browsing on, e.g. a tunnel set in THREADS_REDIRECT_URL.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/dashboard/social/meta", appUrl()));
  if (!threadsConfig()) {
    return NextResponse.redirect(new URL("/dashboard/social/meta?threads=not-configured#threads", appUrl()));
  }

  const state = generateToken();
  await prisma.oAuthState.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { userId: user.id, provider: "threads" }] } });
  await prisma.oAuthState.create({
    data: { stateHash: hashToken(state), userId: user.id, provider: "threads", expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return NextResponse.redirect(threadsAuthorizeUrl(state));
}
