import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { errorMessage } from "@/lib/meta/graph";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { exchangeInstagramCode, exchangeUnifiedCode, upsertInstagramConnection, upsertUnifiedInstagram } from "@/lib/meta/instagram-login";

/** Always return to the main app address, not the public host this request arrived on. */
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

  if (sp.get("error")) return back({ error: sp.get("error_description") || sp.get("error_message") || "Instagram login was cancelled." });
  if (!record || (record.provider !== "instagram" && record.provider !== "instagram-unified") || record.expiresAt.getTime() < Date.now()) {
    return back({ error: "Instagram login expired or was tampered with. Please try again." });
  }
  // Instagram appends "#_" to the code.
  const code = (sp.get("code") ?? "").replace(/#_$/, "");
  if (!code) return back({ error: "Instagram did not return an authorization code." });

  if (record.provider === "instagram-unified") {
    try {
      const { token, expiresAt } = await exchangeUnifiedCode(code);
      const r = await upsertUnifiedInstagram(record.userId, token, expiresAt);
      await logActivity({
        userId: record.userId,
        action: ACTIONS.INSTAGRAM_CONNECT,
        detail: `${r.usernames.map((u) => `@${u}`).join(", ")} (unified login)${r.linked ? `; ${r.linked} already connected via a Facebook Page` : ""}`,
      });
      return back({ connected: r.added ? "instagram" : "instagram-linked" });
    } catch (e) {
      await logActivity({ userId: record.userId, action: ACTIONS.INSTAGRAM_CONNECT, detail: errorMessage(e), success: false });
      return back({ error: errorMessage(e) });
    }
  }

  try {
    const { token, expiresAt } = await exchangeInstagramCode(code);
    const r = await upsertInstagramConnection(record.userId, token, expiresAt);
    await logActivity({
      userId: record.userId,
      action: ACTIONS.INSTAGRAM_CONNECT,
      detail: `@${r.username}${r.alreadyLinked ? " (already connected via its Facebook Page)" : ""}`,
    });
    return back({ connected: r.alreadyLinked ? "instagram-linked" : "instagram" });
  } catch (e) {
    await logActivity({ userId: record.userId, action: ACTIONS.INSTAGRAM_CONNECT, detail: errorMessage(e), success: false });
    return back({ error: errorMessage(e) });
  }
}
