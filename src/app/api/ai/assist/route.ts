import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { aiConfigured, buildPrompt, rateLimited, streamTextResponse } from "@/lib/ai";

/**
 * AI assistant for the composer and inbox: writes, rewrites, hashtags, platform adaptation, post ideas,
 * YouTube titles and reply suggestions. Streams text/plain.
 *
 * POST /api/ai/assist  { task: "write" | "rewrite" | "hashtags" | "adapt" | "ideas" | "yt-title" | "reply", ... }
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!aiConfigured()) return NextResponse.json({ error: "AI isn't set up yet (AI_GATEWAY_API_KEY is missing)." }, { status: 503 });
  if (rateLimited(user.id)) return NextResponse.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const built = buildPrompt(body);
  if ("error" in built) return NextResponse.json({ error: built.error }, { status: 400 });

  return streamTextResponse({
    ...built,
    userId: user.id,
    tag: `assist-${String(body.task)}`,
    signal: req.signal,
    task: body.task === "reply" ? "replies" : "writing",
  });
}
