import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { errorMessage } from "@/lib/meta/graph";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { exchangeLinkedInCode, upsertLinkedInConnection } from "@/lib/linkedin/api";

function back(params: Record<string, string>) {
  const url = new URL("/dashboard/social/connections", appUrl());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const state = sp.get("state") ?? "";
  const record = state ? await prisma.oAuthState.findUnique({ where: { stateHash: hashToken(state) } }) : null;
  if (record) await prisma.oAuthState.delete({ where: { id: record.id } }).catch(() => {});

  const err = sp.get("error");
  if (err) {
    const why =
      err === "user_cancelled_login" || err === "user_cancelled_authorize"
        ? "LinkedIn sign-in was cancelled."
        : err === "unauthorized_scope_error" || err === "invalid_scope_error"
          ? "LinkedIn refused a permission the app hasn't been granted. In the LinkedIn Developer Portal → your app → Products, add “Sign In with LinkedIn using OpenID Connect” (profile, email) and “Share on LinkedIn” (w_member_social), or adjust LINKEDIN_SCOPES."
          : `LinkedIn: ${sp.get("error_description") || err}`;
    return back({ error: why });
  }
  if (!record || record.provider !== "linkedin" || record.expiresAt.getTime() < Date.now()) {
    return back({ error: "LinkedIn sign-in expired or was tampered with. Please try again." });
  }
  const code = sp.get("code");
  if (!code) return back({ error: "LinkedIn did not return an authorization code." });

  try {
    const tokens = await exchangeLinkedInCode(code);
    const r = await upsertLinkedInConnection(record.userId, tokens);
    await logActivity({
      userId: record.userId,
      action: ACTIONS.LINKEDIN_CONNECT,
      detail: `${r.connection.fbUserName}: ${r.profiles ? "profile" : "no profile"}, ${r.pages} company Page(s)`,
    });
    return back({ connected: `linkedin:${r.profiles + r.pages}` });
  } catch (e) {
    await logActivity({ userId: record.userId, action: ACTIONS.LINKEDIN_CONNECT, detail: errorMessage(e), success: false });
    return back({ error: errorMessage(e) });
  }
}
