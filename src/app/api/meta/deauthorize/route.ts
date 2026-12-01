import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { parseSignedRequest } from "@/lib/meta/signed-request";

// Meta calls this when a person removes the app from their Facebook settings.
// Configure in: App Dashboard → Facebook Login → Settings → Deauthorize callback URL.
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const data = parseSignedRequest(String(form.get("signed_request") ?? ""));
  if (!data?.user_id) return NextResponse.json({ error: "invalid signed_request" }, { status: 400 });

  const connections = await prisma.metaConnection.findMany({ where: { fbUserId: data.user_id }, select: { id: true } });
  await prisma.socialAccount.updateMany({
    where: { connectionId: { in: connections.map((c) => c.id) } },
    data: { status: "DISCONNECTED", lastError: "App access was removed on Facebook" },
  });
  return NextResponse.json({ ok: true });
}
