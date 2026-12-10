import { NextResponse, type NextRequest } from "next/server";
import { createId } from "@/lib/ids";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import {
  blobPathname,
  deleteBlobByPathname,
  inspectUpload,
  isBlobStorageEnabled,
  probeVideo,
  readBlobHeadAndSample,
  saveMediaFile,
  serializeMedia,
  sniff,
} from "@/lib/media";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { UPLOAD_LIMITS, formatBytes } from "@/lib/meta/rules";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

const optInt = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= max ? Math.round(v) : null);
const optDur = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 86400 ? Math.round(v * 100) / 100 : null);

async function finalizeBlobUpload(req: NextRequest, userId: string) {
  if (!isBlobStorageEnabled()) return fail("Blob storage is not configured.", 400);

  let body: { blobId?: string; ext?: string; originalName?: string; width?: unknown; height?: unknown; duration?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid upload metadata.");
  }

  const blobId = typeof body.blobId === "string" ? body.blobId : "";
  const ext = typeof body.ext === "string" ? body.ext.toLowerCase() : "";
  let pathname: string;
  try {
    pathname = blobPathname(userId, blobId, ext);
  } catch {
    return fail("Invalid upload reference.");
  }

  let size: number;
  let buf: Buffer;
  try {
    ({ size, buf } = await readBlobHeadAndSample(pathname));
  } catch {
    return fail("Uploaded file could not be found in storage.", 404);
  }

  const cleanup = () => deleteBlobByPathname(pathname).catch(() => undefined);

  if (size <= 0 || size > UPLOAD_LIMITS.videoMaxBytes) {
    await cleanup();
    return fail("File is too large. Videos must be 200 MB or smaller.", 413);
  }

  const used = await prisma.media.aggregate({ where: { userId }, _sum: { size: true } });
  if ((used._sum.size ?? 0) + size > UPLOAD_LIMITS.userQuotaBytes) {
    await cleanup();
    return fail(`Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}). Delete old uploads first.`);
  }

  const detected = sniff(buf);
  if (!detected || detected.ext !== ext) {
    await cleanup();
    return fail("Unsupported file. Upload a JPEG, PNG or GIF image, an MP4/MOV video, or MP3/M4A/WAV/OGG audio.");
  }

  let width: number | null = null;
  let height: number | null = null;
  let duration: number | null = null;

  if (detected.kind === "IMAGE") {
    const info = inspectUpload(buf);
    if (!info.ok) {
      await cleanup();
      return fail(info.error);
    }
    width = info.width;
    height = info.height;
  } else {
    const v = probeVideo(buf);
    width = v.width ?? optInt(body.width, 16384);
    height = v.height ?? optInt(body.height, 16384);
    duration = v.duration ?? optDur(body.duration);
    if (duration !== null && duration <= 0) {
      await cleanup();
      return fail("This video has no playable content.");
    }
  }

  const media = await prisma.media.create({
    data: {
      id: blobId,
      userId,
      kind: detected.kind,
      mime: detected.mime,
      ext: detected.ext,
      size,
      width,
      height,
      duration,
      originalName: (typeof body.originalName === "string" && body.originalName ? body.originalName : `upload.${detected.ext}`).slice(0, 255),
    },
  });
  await logActivity({ userId, action: ACTIONS.MEDIA_UPLOAD, detail: `${media.originalName} (${formatBytes(media.size)})` });
  return NextResponse.json({ media: serializeMedia(media) }, { status: 201 });
}

// Upload one image or video (multipart field "file", or JSON metadata to finalize a Blob client upload).
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);

  if (req.headers.get("content-type")?.includes("application/json")) {
    return finalizeBlobUpload(req, user.id);
  }

  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > UPLOAD_LIMITS.videoMaxBytes + 1024 * 1024) return fail("File is too large. Videos must be 200 MB or smaller.", 413);

  let file: File | null = null;
  try {
    const form = await req.formData();
    const f = form.get("file");
    file = f instanceof File ? f : null;
  } catch {
    return fail("Upload was interrupted or malformed.");
  }
  if (!file || file.size === 0) return fail("Choose a file to upload.");
  if (file.size > UPLOAD_LIMITS.videoMaxBytes) return fail("File is too large. Videos must be 200 MB or smaller.", 413);

  const used = await prisma.media.aggregate({ where: { userId: user.id }, _sum: { size: true } });
  if ((used._sum.size ?? 0) + file.size > UPLOAD_LIMITS.userQuotaBytes) {
    return fail(`Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}). Delete old uploads first.`);
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const info = inspectUpload(buf);
  if (!info.ok) return fail(info.error);

  const id = createId();
  await saveMediaFile(user.id, id, info.ext, buf, info.mime);
  const media = await prisma.media.create({
    data: {
      id,
      userId: user.id,
      kind: info.kind,
      mime: info.mime,
      ext: info.ext,
      size: buf.length,
      width: info.width,
      height: info.height,
      duration: info.duration,
      originalName: (file.name || `upload.${info.ext}`).slice(0, 255),
    },
  });
  await logActivity({ userId: user.id, action: ACTIONS.MEDIA_UPLOAD, detail: `${media.originalName} (${formatBytes(media.size)})` });

  return NextResponse.json({ media: serializeMedia(media) }, { status: 201 });
}

// The signed-in user's uploads, newest first, a page at a time (?cursor=<last id>&limit=30).
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return fail("Not signed in", 401);
  const url = new URL(request.url);
  const limit = Math.min(60, Math.max(1, Number(url.searchParams.get("limit")) || 30));
  const cursor = url.searchParams.get("cursor");
  const items = await prisma.media.findMany({
    where: { userId: user.id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const more = items.length > limit;
  const page = more ? items.slice(0, limit) : items;
  return NextResponse.json({ media: page.map(serializeMedia), nextCursor: more ? page[page.length - 1].id : null });
}
