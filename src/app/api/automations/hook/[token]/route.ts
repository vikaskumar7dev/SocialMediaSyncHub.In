import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { startAutomationRun } from "@/lib/automation/engine";
import { errorMessage } from "@/lib/meta/graph";
import type { Trigger } from "@/lib/automation/types";

/**
 * Incoming webhook for automations with a "webhook" trigger.
 *   POST /api/automations/hook/{token}   JSON body (e.g. {"text": "…"}), form data, or plain text
 *   GET  /api/automations/hook/{token}?text=…
 * The token is a long random secret shown once in the automation editor; anyone with the URL can trigger it.
 */
async function handle(req: NextRequest, token: string) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const a = await prisma.automation.findUnique({ where: { hookToken: token } });
  if (!a || (a.trigger as Trigger).type !== "webhook") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!a.enabled) return NextResponse.json({ error: "This automation is turned off." }, { status: 409 });

  let input: Record<string, unknown> = Object.fromEntries(req.nextUrl.searchParams);
  if (req.method === "POST") {
    const type = req.headers.get("content-type") ?? "";
    const raw = (await req.text()).slice(0, 100_000);
    if (type.includes("json")) {
      try {
        const body = JSON.parse(raw);
        input = { ...input, ...(body && typeof body === "object" && !Array.isArray(body) ? body : { data: body }) };
      } catch {
        return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
      }
    } else if (type.includes("form")) {
      input = { ...input, ...Object.fromEntries(new URLSearchParams(raw)) };
    } else if (raw.trim()) {
      input = { ...input, text: raw.trim() };
    }
  }

  try {
    const runId = await startAutomationRun(a.id, "webhook", input);
    return NextResponse.json({ ok: true, runId }, { status: 202 });
  } catch (e) {
    return NextResponse.json({ error: errorMessage(e) }, { status: 429 });
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, (await ctx.params).token);
}
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, (await ctx.params).token);
}
