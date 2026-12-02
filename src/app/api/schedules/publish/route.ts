import { handleSchedule } from "@vercel/schedules";
import { runPublishJob } from "@/lib/publish-job";

// Private Vercel Schedule handler (invoked only via schedule/v1beta trigger, not publicly routable).
export const POST = handleSchedule(async (metadata) => {
  const result = await runPublishJob();
  console.log(`[schedule:${metadata.name}] run=${metadata.executionId} scheduledAt=${metadata.scheduledAt.toISOString()} processed=${result.processed}`);
});
