import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/dal";
import { rateLimited, streamTextResponse } from "@/lib/ai";

/**
 * POST /api/ai/playground  { prompt, modelRef?, task? }  →  text stream
 * Try any of the user's models (or a task's current choice) with their brand voice applied.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (rateLimited(user.id)) return NextResponse.json({ error: "Too many AI requests. Wait a minute and try again." }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { prompt?: unknown; modelRef?: unknown; task?: unknown } | null;
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim().slice(0, 4000) : "";
  if (!prompt) return NextResponse.json({ error: "Write a prompt." }, { status: 400 });
  const modelRef =
    typeof body?.modelRef === "string" && /^(builtin|gateway:[\w./:-]{1,200}|key:[\w-]{1,40}:.{1,200})$/.test(body.modelRef) ? body.modelRef : undefined;
  const task = body?.task === "replies" || body?.task === "clips" ? body.task : "writing";

  return streamTextResponse({
    system: "You are a helpful social media assistant for a small business. Answer the request directly.",
    prompt,
    userId: user.id,
    tag: "playground",
    signal: req.signal,
    task,
    modelRef,
  });
}
