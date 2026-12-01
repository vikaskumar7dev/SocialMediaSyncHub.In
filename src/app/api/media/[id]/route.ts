import { NextResponse, type NextRequest } from "next/server";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { deleteMediaFile, mediaPath } from "@/lib/media";
import { ACTIONS, logActivity } from "@/lib/meta/activity";

// Streams a user's own upload (supports Range so videos can be previewed and scrubbed).
export async function GET(req: NextRequest, ctx: RouteContext<"/api/media/[id]">) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not found", { status: 404 });
  const { id } = await ctx.params;
  const media = await prisma.media.findFirst({ where: { id, userId: user.id } });
  if (!media) return new NextResponse("Not found", { status: 404 });

  const file = mediaPath(user.id, media.id, media.ext);
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return new NextResponse("File missing", { status: 410 });
  }

  const headers: Record<string, string> = {
    "Content-Type": media.mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  };

  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new NextResponse(stream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }

  const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
  return new NextResponse(stream, { headers: { ...headers, "Content-Length": String(size) } });
}

// Delete an upload unless a draft or scheduled post still needs it.
export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/media/[id]">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const { id } = await ctx.params;
  const media = await prisma.media.findFirst({ where: { id, userId: user.id } });
  if (!media) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const pending = await prisma.post.count({
    where: { media: { some: { mediaId: media.id } }, status: { in: ["DRAFT", "SCHEDULED", "PUBLISHING", "FAILED"] } },
  });
  if (pending) {
    return NextResponse.json(
      { error: `This file is attached to ${pending} draft, scheduled or failed post${pending > 1 ? "s" : ""}. Delete those first.` },
      { status: 409 },
    );
  }

  // Published posts keep their record; they just lose the local copy of the file.
  await prisma.$transaction([prisma.postMedia.deleteMany({ where: { mediaId: media.id } }), prisma.media.delete({ where: { id: media.id } })]);
  await deleteMediaFile(user.id, media.id, media.ext);
  await logActivity({ userId: user.id, action: ACTIONS.MEDIA_DELETE, detail: media.originalName });
  return NextResponse.json({ ok: true });
}
