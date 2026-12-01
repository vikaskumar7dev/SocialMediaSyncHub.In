import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { getCurrentUser } from "@/lib/dal";
import { exchangeCodeForLongLivedToken, upsertConnection } from "@/lib/meta/accounts";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { errorMessage } from "@/lib/meta/graph";

const OAUTH_STATE_COOKIE = "meta_oauth_state";

const ALLOWED_RETURN = ["/dashboard/social", "/dashboard/social/inbox", "/dashboard/social/whatsapp", "/dashboard/social/meta"];

function back(req: NextRequest, params: Record<string, string>, path = "/dashboard/social") {
  const url = new URL(ALLOWED_RETURN.includes(path) ? path : "/dashboard/social", req.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));

  const store = await cookies();
  const saved = store.get(OAUTH_STATE_COOKIE)?.value ?? "";
  store.delete({ name: OAUTH_STATE_COOKIE, path: "/api/meta" });

  const [savedState, savedUserId, savedReturn] = saved.split(".");
  let returnTo = "/dashboard/social";
  try {
    if (savedReturn) returnTo = Buffer.from(savedReturn, "base64url").toString("utf8");
  } catch {}

  const sp = req.nextUrl.searchParams;
  if (sp.get("error")) {
    return back(req, { error: sp.get("error_description") || "Facebook login was cancelled." }, returnTo);
  }

  const state = sp.get("state") ?? "";
  if (!savedState || !state || !safeEqual(savedState, state) || savedUserId !== user.id) {
    return back(req, { error: "Login session expired or was tampered with. Please try again." });
  }

  const code = sp.get("code");
  if (!code) return back(req, { error: "Facebook did not return an authorization code." });

  try {
    const { token, expiresAt } = await exchangeCodeForLongLivedToken(code);
    const result = await upsertConnection(user.id, token, expiresAt);
    await logActivity({
      userId: user.id,
      action: ACTIONS.CONNECT,
      detail: `${result.connection.fbUserName}: ${result.facebook} Facebook page(s), ${result.instagram} Instagram account(s)`,
    });
    return back(req, { connected: `${result.facebook}:${result.instagram}` }, returnTo);
  } catch (e) {
    console.error("[meta] callback failed", e);
    await logActivity({ userId: user.id, action: ACTIONS.CONNECT, detail: errorMessage(e), success: false });
    return back(req, { error: errorMessage(e) }, returnTo);
  }
}
