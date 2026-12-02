import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { generateToken, hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { linkedinAuthorizeUrl, linkedinConfig } from "@/lib/linkedin/api";

// Starts LinkedIn sign-in. OAuth state is kept server-side (single use, 10 minutes).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/dashboard/social/connections", appUrl()));
  if (!linkedinConfig()) return NextResponse.redirect(new URL("/dashboard/social/connections?error=LinkedIn+is+not+configured", appUrl()));

  const state = generateToken();
  await prisma.oAuthState.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { userId: user.id, provider: "linkedin" }] } });
  await prisma.oAuthState.create({
    data: { stateHash: hashToken(state), userId: user.id, provider: "linkedin", expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return NextResponse.redirect(linkedinAuthorizeUrl(state));
}
