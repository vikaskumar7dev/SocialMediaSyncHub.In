import { NextResponse, type NextRequest } from "next/server";
import { issueSignedToken } from "@vercel/blob";
import { handleUploadPresigned, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { createId } from "@/lib/ids";
import { getCurrentUser } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { isBlobStorageEnabled } from "@/lib/media";
import { UPLOAD_LIMITS, formatBytes } from "@/lib/meta/rules";

const ALLOWED_EXT = new Set(["jpg", "png", "gif", "mp4", "mov", "mp3", "m4a", "wav", "ogg"]);

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!isBlobStorageEnabled()) return NextResponse.json({ enabled: false });
  return NextResponse.json({ enabled: true, userId: user.id, id: createId() });
}

export async function POST(req: NextRequest) {
  if (!isBlobStorageEnabled()) return NextResponse.json({ error: "Blob storage not configured" }, { status: 404 });

  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  let body: HandleUploadPresignedBody;
  try {
    body = (await req.json()) as HandleUploadPresignedBody;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  try {
    const jsonResponse = await handleUploadPresigned({
      body,
      request: req,
      getSignedToken: async (pathname) => {
        const match = pathname.match(/^uploads\/([a-z0-9]+)\/([a-z0-9]+)\.([a-z0-9]+)$/i);
        if (!match || match[1] !== user.id || !ALLOWED_EXT.has(match[3].toLowerCase())) {
          throw new Error("Invalid upload path");
        }
        const used = await prisma.media.aggregate({ where: { userId: user.id }, _sum: { size: true } });
        const remaining = UPLOAD_LIMITS.userQuotaBytes - (used._sum.size ?? 0);
        if (remaining <= 0) {
          throw new Error(`Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}). Delete old uploads first.`);
        }
        const maximumSizeInBytes = Math.min(UPLOAD_LIMITS.videoMaxBytes, remaining);
        const token = await issueSignedToken({
          pathname,
          operations: ["put"],
          allowedContentTypes: [...UPLOAD_LIMITS.imageMimes, ...UPLOAD_LIMITS.videoMimes, ...UPLOAD_LIMITS.audioMimes],
          maximumSizeInBytes,
        });
        return {
          token,
          urlOptions: { allowOverwrite: true, addRandomSuffix: false, maximumSizeInBytes },
        };
      },
    });
    return NextResponse.json(jsonResponse);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload authorization failed" }, { status: 400 });
  }
}
