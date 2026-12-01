import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { generateToken } from "@/lib/tokens";
import { UNLOCKABLE, metaConfig, metaScopes, oauthRedirectUri, type Unlockable } from "@/lib/meta/config";

const OAUTH_STATE_COOKIE = "meta_oauth_state";

// Starts Facebook Login for the signed-in platform user.
//   ?rerequest=1         ask again for permissions the user declined
//   ?unlock=inbox|whatsapp  also request that optional product's permissions
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login?next=/dashboard/social", req.url));

  const { appId, version } = metaConfig();
  const unlock = req.nextUrl.searchParams.get("unlock");
  if (unlock && !(unlock in UNLOCKABLE)) return NextResponse.redirect(new URL("/dashboard/social/meta?error=Unknown+feature", req.url));

  // Keep any optional permissions the user already granted, so re-connecting doesn't drop them.
  const conns = await prisma.metaConnection.findMany({ where: { userId: user.id, kind: "FACEBOOK" }, select: { scopes: true } });
  const alreadyGranted = new Set(conns.flatMap((c) => c.scopes.split(",")));
  const optional = Object.values(UNLOCKABLE)
    .flatMap((u) => u.scopes)
    .filter((s) => alreadyGranted.has(s));
  const extra = unlock ? UNLOCKABLE[unlock as Unlockable].scopes : [];
  const scopes = [...new Set([...metaScopes(), ...optional, ...extra])];

  const state = generateToken();
  const returnTo = unlock ? `/dashboard/social/${unlock === "inbox" ? "inbox" : "whatsapp"}` : "/dashboard/social";
  (await cookies()).set(OAUTH_STATE_COOKIE, `${state}.${user.id}.${Buffer.from(returnTo).toString("base64url")}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/meta",
    maxAge: 600,
  });

  const url = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", oauthRedirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", scopes.join(","));
  if (req.nextUrl.searchParams.get("rerequest") || unlock) url.searchParams.set("auth_type", "rerequest");

  return NextResponse.redirect(url);
}
