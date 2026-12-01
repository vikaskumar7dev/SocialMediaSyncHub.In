import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { errorMessage } from "@/lib/meta/graph";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { exchangeGoogleCode, upsertGoogleConnection } from "@/lib/google/youtube";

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

  if (sp.get("error")) return back({ error: sp.get("error") === "access_denied" ? "Google sign-in was cancelled." : `Google: ${sp.get("error")}` });
  if (!record || record.provider !== "google" || record.expiresAt.getTime() < Date.now()) {
    return back({ error: "Google sign-in expired or was tampered with. Please try again." });
  }
  const code = sp.get("code");
  if (!code) return back({ error: "Google did not return an authorization code." });

  // The user must have granted the YouTube scopes (Google lets people untick them).
  const granted = (sp.get("scope") ?? "").split(" ");
  if (granted.length > 1 && !granted.some((s) => s.includes("youtube"))) {
    return back({ error: "YouTube access wasn't granted. Connect again and allow the YouTube permissions." });
  }

  try {
    const tokens = await exchangeGoogleCode(code);
    const r = await upsertGoogleConnection(record.userId, tokens);
    await logActivity({ userId: record.userId, action: ACTIONS.GOOGLE_CONNECT, detail: `${r.connection.fbUserName}: ${r.channels} YouTube channel(s)` });
    return back({ connected: `youtube:${r.channels}` });
  } catch (e) {
    await logActivity({ userId: record.userId, action: ACTIONS.GOOGLE_CONNECT, detail: errorMessage(e), success: false });
    return back({ error: errorMessage(e) });
  }
}
