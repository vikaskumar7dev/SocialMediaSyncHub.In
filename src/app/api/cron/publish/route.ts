import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { checkPublishedPosts, processDuePosts } from "@/lib/meta/publish";
import { refreshThreadsTokens } from "@/lib/meta/threads";
import { refreshInstagramTokens } from "@/lib/meta/instagram-login";

// Publishes scheduled posts that are due. Call it every minute from any scheduler:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/publish
// (The app also runs this in-process every minute unless SCHEDULER_ENABLED=false.)
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = secret.length > 0 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const result = await processDuePosts();

  // Every 10 minutes, confirm a batch of published posts still exist (deleted-on-Facebook detection).
  let check: Awaited<ReturnType<typeof checkPublishedPosts>> | null = null;
  const g = globalThis as unknown as { __smshLastPostCheck?: number };
  if (!g.__smshLastPostCheck || Date.now() - g.__smshLastPostCheck > CHECK_EVERY_MS) {
    g.__smshLastPostCheck = Date.now();
    check = await checkPublishedPosts({ limit: 50, olderThanMs: 30 * 60 * 1000 });
    // Threads tokens last 60 days; refresh the ones close to expiring.
    await refreshThreadsTokens().catch(() => 0);
    await refreshInstagramTokens().catch(() => undefined);
  }
  return NextResponse.json({ ok: true, ...result, check });
}

const CHECK_EVERY_MS = 10 * 60 * 1000;
