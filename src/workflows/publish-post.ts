import { sleep } from "workflow";
import { addFirstComment, markFailed, markPublished, sendPostToPlatform } from "@/lib/meta/publish";

/**
 * Durable publishing of one scheduled post (Vercel Workflow DevKit).
 *
 * Each step is retried independently and the run survives restarts and deploys:
 *   1. send to the platform  — retried only after a rate limit (nothing was created), up to 4 tries, 2 → 4 → 8 min apart
 *   2. first comment         — once; a failure becomes a warning on the post
 *   3. mark published / failed
 * Steps are idempotent (see src/lib/meta/publish.ts), so a replay never publishes a second copy.
 */
export async function publishPostWorkflow(postId: string) {
  "use workflow";

  let wait = 2;
  for (let attempt = 1; ; attempt++) {
    const sent = await sendStep(postId);
    if (sent.ok) break;
    if ("skipped" in sent) return { postId, status: "SKIPPED", reason: sent.error };
    if (!sent.retryable || attempt >= 4) {
      await failStep(postId, sent.error);
      return { postId, status: "FAILED", reason: sent.error };
    }
    await sleep(`${wait}m`);
    wait *= 2;
  }

  const warning = await firstCommentStep(postId);
  await publishedStep(postId, warning);
  return { postId, status: "PUBLISHED", warning };
}

async function sendStep(postId: string) {
  "use step";
  return sendPostToPlatform(postId);
}
// Sending must never be retried blindly: a timeout could mean the platform already accepted the post.
// sendPostToPlatform reports retryable errors itself, and the workflow decides when to try again.
sendStep.maxRetries = 0;

async function firstCommentStep(postId: string) {
  "use step";
  return addFirstComment(postId);
}
firstCommentStep.maxRetries = 0; // a retried comment could appear twice

async function publishedStep(postId: string, warning: string | null) {
  "use step";
  await markPublished(postId, warning);
}

async function failStep(postId: string, error: string) {
  "use step";
  await markFailed(postId, error);
}
