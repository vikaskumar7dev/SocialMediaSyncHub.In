import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { generateToken, hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { instagramAuthorizeUrl, instagramLoginConfig, instagramUnifiedAuthorizeUrl, instagramUnifiedConfig } from "@/lib/meta/instagram-login";

// Connects Instagram professional accounts without a Facebook Page.
//  - Unified login (META_IG_CONFIG_ID): Facebook Login for Business config marked "Instagram Login Compatible". New apps get only this.
//  - Instagram Login (INSTAGRAM_APP_ID/SECRET): older apps.
// State is kept server-side (single use, 10 minutes).
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/dashboard/social/connections", appUrl()));

  const provider = instagramUnifiedConfig() ? "instagram-unified" : instagramLoginConfig() ? "instagram" : null;
  if (!provider) return NextResponse.redirect(new URL("/dashboard/social/connections?error=Instagram+is+not+configured", appUrl()));

  const state = generateToken();
  await prisma.oAuthState.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { userId: user.id, provider: { in: ["instagram", "instagram-unified"] } }] },
  });
  await prisma.oAuthState.create({
    data: { stateHash: hashToken(state), userId: user.id, provider, expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return NextResponse.redirect(provider === "instagram-unified" ? instagramUnifiedAuthorizeUrl(state) : instagramAuthorizeUrl(state));
}
