import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { listSources } from "@/lib/clips/sources";

/** GET /api/clips/sources → videos (live, uploads, reels, clips) from connected and followed channels. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  return NextResponse.json(await listSources(user.id), { headers: { "Cache-Control": "no-store" } });
}
