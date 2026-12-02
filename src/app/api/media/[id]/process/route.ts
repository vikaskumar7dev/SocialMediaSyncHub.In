import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { createId } from "@/lib/ids";
import { inspectUpload, readMediaAsBlob, saveMediaFile, serializeMedia } from "@/lib/media";
import { MEDIA_PRESETS, isMediaPreset } from "@/lib/media-presets";
import { processInSandbox, sandboxConfigured } from "@/lib/media-sandbox";
import { formatBytes, UPLOAD_LIMITS } from "@/lib/meta/rules";
import { errorMessage } from "@/lib/meta/graph";
import { ACTIONS, logActivity } from "@/lib/meta/activity";

// Video encoding can take a few minutes.
export const maxDuration = 300;

/**
 * POST /api/media/{id}/process  { preset }  →  { media }
 * Converts, compresses or crops one of the user's uploads with ffmpeg in a Vercel Sandbox and saves the result
 * as a new upload (the original is kept).
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!sandboxConfigured()) {
    return NextResponse.json({ error: "Media processing isn't set up (run `vercel env pull` to get VERCEL_OIDC_TOKEN)." }, { status: 503 });
  }

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { preset?: unknown } | null;
  const preset = body?.preset;
  if (!isMediaPreset(preset)) return NextResponse.json({ error: "Unknown processing option." }, { status: 400 });

  const media = await prisma.media.findFirst({ where: { id, userId: user.id } });
  if (!media) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const def = MEDIA_PRESETS.find((p) => p.key === preset)!;
  if (!def.kinds.includes(media.kind)) {
    return NextResponse.json({ error: `“${def.label}” only works on ${def.kinds.join(" or ").toLowerCase()}s.` }, { status: 400 });
  }

  const used = await prisma.media.aggregate({ where: { userId: user.id }, _sum: { size: true } });
  if ((used._sum.size ?? 0) + media.size > UPLOAD_LIMITS.userQuotaBytes) {
    return NextResponse.json({ error: `Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}). Delete old uploads first.` }, { status: 400 });
  }

  try {
    const input = Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer());
    const out = await processInSandbox(input, media.ext, media.kind, preset);
    const info = inspectUpload(out.data);
    if (!info.ok) return NextResponse.json({ error: `The processed file can't be used: ${info.error}` }, { status: 422 });

    const newId = createId();
    await saveMediaFile(user.id, newId, info.ext, out.data, info.mime);
    const base = media.originalName.replace(/\.[^.]+$/, "");
    const created = await prisma.media.create({
      data: {
        id: newId,
        userId: user.id,
        kind: info.kind,
        mime: info.mime,
        ext: info.ext,
        size: out.data.length,
        width: info.width,
        height: info.height,
        duration: info.duration,
        originalName: `${base}-${preset}.${info.ext}`.slice(0, 255),
      },
    });
    await logActivity({
      userId: user.id,
      action: ACTIONS.MEDIA_UPLOAD,
      detail: `${def.label}: ${media.originalName} → ${created.originalName} (${formatBytes(media.size)} → ${formatBytes(created.size)}${out.cached ? ", cached" : ""})`,
    });
    return NextResponse.json({ media: serializeMedia(created), cached: out.cached }, { status: 201 });
  } catch (e) {
    console.warn("[media-sandbox]", errorMessage(e));
    return NextResponse.json({ error: errorMessage(e) }, { status: 502 });
  }
}
