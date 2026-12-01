import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { generateToken } from "@/lib/tokens";
import { appUrl } from "@/lib/meta/config";
import { parseSignedRequest } from "@/lib/meta/signed-request";

// Meta "Data Deletion Request" callback (required for Live mode).
// Configure in: App Dashboard → App settings → Basic → Data deletion request URL.
// Deletes every connection, account, post and stored token tied to that Facebook user.
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const data = parseSignedRequest(String(form.get("signed_request") ?? ""));
  if (!data?.user_id) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });

  // Cascades to SocialAccount → Post / ActivityLog(account set null).
  await prisma.metaConnection.deleteMany({ where: { fbUserId: data.user_id } });

  const code = generateToken().slice(0, 16);
  console.log(`[meta] data deletion for fb user ${data.user_id}, confirmation ${code}`);
  return NextResponse.json({
    url: `${appUrl()}/data-deletion?code=${code}`,
    confirmation_code: code,
  });
}
