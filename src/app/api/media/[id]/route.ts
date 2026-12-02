import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { deleteMediaFile, serveMediaResponse } from "@/lib/media";
import { ACTIONS, logActivity } from "@/lib/meta/activity";

// Streams a user's own upload (supports Range so videos can be previewed and scrubbed).
export async function GET(req: NextRequest, ctx: RouteContext<"/api/media/[id]">) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Not found", { status: 404 });
  const { id } = await ctx.params;
  const media = await prisma.media.findFirst({ where: { id, userId: user.id } });
  if (!media) return new NextResponse("Not found", { status: 404 });

  return serveMediaResponse(req.headers.get("range"), media, "private, max-age=3600", 410, "File missing");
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
