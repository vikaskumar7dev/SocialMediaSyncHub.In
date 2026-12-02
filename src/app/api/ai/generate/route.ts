import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { aiConfigured, rateLimited, streamTextResponse } from "@/lib/ai";

/**
 * Free-form streaming text generation through Vercel AI Gateway.
 *
 * POST /api/ai/generate  { "prompt": "..." }  ->  text/plain stream of the generated text.
 * Signed-in users only (every call spends AI Gateway credits). For app features use /api/ai/assist.
 */

const MAX_PROMPT = 4000;

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (!aiConfigured()) return NextResponse.json({ error: "AI Gateway is not configured (AI_GATEWAY_API_KEY missing)." }, { status: 503 });
  if (rateLimited(user.id)) return NextResponse.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { prompt?: unknown } | null;
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) return NextResponse.json({ error: "prompt is required." }, { status: 400 });
  if (prompt.length > MAX_PROMPT) return NextResponse.json({ error: `prompt is limited to ${MAX_PROMPT} characters.` }, { status: 400 });

  return streamTextResponse({ prompt, userId: user.id, tag: "generate", signal: req.signal });
}
