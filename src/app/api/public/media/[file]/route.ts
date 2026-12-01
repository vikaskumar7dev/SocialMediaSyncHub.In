import { NextResponse, type NextRequest } from "next/server";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { prisma } from "@/lib/db";
import { mediaPath } from "@/lib/media";
import { verifyMediaSignature } from "@/lib/public-media";

// Public, signed, expiring access to one uploaded file (for Instagram/Threads to fetch). No login.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/public/media/[file]">) {
  const { file } = await ctx.params;
  const id = file.replace(/\.[a-z0-9]+$/i, "");
  const sp = req.nextUrl.searchParams;
  if (!/^[a-z0-9]+$/i.test(id) || !verifyMediaSignature(id, sp.get("e"), sp.get("s"))) {
    return new NextResponse("Not found", { status: 404 });
  }
  const media = await prisma.media.findUnique({ where: { id } });
  if (!media) return new NextResponse("Not found", { status: 404 });

  const path = mediaPath(media.userId, media.id, media.ext);
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
  const headers: Record<string, string> = {
    "Content-Type": media.mime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=600",
    "X-Content-Type-Options": "nosniff",
  };

  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    return new NextResponse(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
    });
  }
  return new NextResponse(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: { ...headers, "Content-Length": String(size) } });
}
