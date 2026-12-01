import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { hashToken } from "@/lib/tokens";
import { exchangeThreadsCode, upsertThreadsConnection } from "@/lib/meta/threads";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { errorMessage } from "@/lib/meta/graph";
import { appUrl } from "@/lib/meta/config";

/** Always send the user back to the main app address (not the tunnel host this request came in on). */
function back(params: Record<string, string>) {
  const url = new URL("/dashboard/social", appUrl());
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const state = sp.get("state") ?? "";

  // Look up (and consume) the server-side state: this identifies the user without relying on cookies.
  const record = state ? await prisma.oAuthState.findUnique({ where: { stateHash: hashToken(state) } }) : null;
  if (record) await prisma.oAuthState.delete({ where: { id: record.id } }).catch(() => {});
  const valid = record && record.provider === "threads" && record.expiresAt.getTime() > Date.now();

  if (sp.get("error")) return back({ error: sp.get("error_description") || "Threads login was cancelled." });
  if (!valid) return back({ error: "Threads login expired or was tampered with. Please try again." });

  // Threads sometimes appends "#_" to the code.
  const code = (sp.get("code") ?? "").replace(/#_$/, "");
  if (!code) return back({ error: "Threads did not return an authorization code." });

  const userId = record.userId;
  try {
    const { token, expiresAt } = await exchangeThreadsCode(code);
    const r = await upsertThreadsConnection(userId, token, expiresAt);
    await logActivity({ userId, action: ACTIONS.THREADS_CONNECT, detail: `@${r.username}` });
    return back({ connected: "threads" });
  } catch (e) {
    await logActivity({ userId, action: ACTIONS.THREADS_CONNECT, detail: errorMessage(e), success: false });
    return back({ error: errorMessage(e) });
  }
}
