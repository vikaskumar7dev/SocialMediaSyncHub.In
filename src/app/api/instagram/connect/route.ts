import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { generateToken, hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { instagramAuthorizeUrl, instagramLoginConfig } from "@/lib/meta/instagram-login";

// Starts "Instagram Login" for Instagram professional accounts without a Facebook Page.
// State is server-side because Instagram returns through the public base URL, not localhost.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/dashboard/social/connections", appUrl()));
  if (!instagramLoginConfig()) return NextResponse.redirect(new URL("/dashboard/social/connections?error=Instagram+Login+is+not+configured", appUrl()));

  const state = generateToken();
  await prisma.oAuthState.deleteMany({ where: { OR: [{ expiresAt: { lt: new Date() } }, { userId: user.id, provider: "instagram" }] } });
  await prisma.oAuthState.create({
    data: { stateHash: hashToken(state), userId: user.id, provider: "instagram", expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return NextResponse.redirect(instagramAuthorizeUrl(state));
}
