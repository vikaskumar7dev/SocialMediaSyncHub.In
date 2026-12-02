import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runPublishJob } from "@/lib/publish-job";

// Publishes scheduled posts that are due. Call it every minute from any scheduler:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-host/api/cron/publish
// (The app also runs this in-process every minute unless SCHEDULER_ENABLED=false.)
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const ok = secret.length > 0 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const result = await runPublishJob();
  return NextResponse.json({ ok: true, ...result });
}
