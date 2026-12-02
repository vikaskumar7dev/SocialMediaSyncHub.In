import "server-only";
import { checkPublishedPosts, processDuePosts } from "@/lib/meta/publish";
import { refreshThreadsTokens } from "@/lib/meta/threads";
import { refreshInstagramTokens } from "@/lib/meta/instagram-login";

const CHECK_EVERY_MS = 10 * 60 * 1000;

/**
 * Publishes due scheduled posts and periodically verifies published posts and refreshes tokens.
 * Shared by `/api/cron/publish` (local/external cron) and `/api/schedules/publish` (Vercel Schedules).
 */
export async function runPublishJob() {
  const result = await processDuePosts();
  // Scheduled automations (locally every minute; on Vercel each time the cron schedule fires).
  const automations = await import("@/lib/automation/engine").then((m) => m.processDueAutomations()).catch(() => ({ started: 0 }));

  // Every 10 minutes, confirm a batch of published posts still exist and refresh expiring tokens.
  let check: Awaited<ReturnType<typeof checkPublishedPosts>> | null = null;
  const g = globalThis as unknown as { __smshLastPostCheck?: number };
  if (!g.__smshLastPostCheck || Date.now() - g.__smshLastPostCheck > CHECK_EVERY_MS) {
    g.__smshLastPostCheck = Date.now();
    check = await checkPublishedPosts({ limit: 50, olderThanMs: 30 * 60 * 1000 });
    await refreshThreadsTokens().catch(() => 0);
    await refreshInstagramTokens().catch(() => undefined);
  }

  return { ...result, automations, check };
}
