import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { serveMediaResponse } from "@/lib/media";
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

  return serveMediaResponse(req.headers.get("range"), media, "private, max-age=600", 404, "Not found");
}
