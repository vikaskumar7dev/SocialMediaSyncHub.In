import "server-only";
import path from "node:path";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { imageSize } from "image-size";
import { UPLOAD_LIMITS } from "./meta/rules";

// Files live outside /public and are only served to their owner via /api/media/[id].
export function mediaRoot() {
  // Runtime user data: tell the bundler not to trace this folder into the build output.
  return path.resolve(/*turbopackIgnore: true*/ process.env.MEDIA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "storage", "uploads"));
}

export function mediaPath(userId: string, id: string, ext: string) {
  // ids are cuids (alphanumeric) so they can't escape the folder.
  if (!/^[a-z0-9]+$/i.test(userId) || !/^[a-z0-9]+$/i.test(id) || !/^[a-z0-9]+$/.test(ext)) {
    throw new Error("Invalid media path");
  }
  return path.join(/*turbopackIgnore: true*/ mediaRoot(), userId, `${id}.${ext}`);
}

export async function saveMediaFile(userId: string, id: string, ext: string, data: Uint8Array) {
  const file = mediaPath(userId, id, ext);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  return file;
}

export async function deleteMediaFile(userId: string, id: string, ext: string) {
  await rm(mediaPath(userId, id, ext), { force: true });
}

export type MediaDTO = ReturnType<typeof serializeMedia>;

/** Shape sent to the browser. */
export function serializeMedia(m: {
  id: string;
  kind: "IMAGE" | "VIDEO";
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  originalName: string;
  createdAt: Date;
}) {
  return {
    id: m.id,
    kind: m.kind,
    mime: m.mime,
    size: m.size,
    width: m.width,
    height: m.height,
    duration: m.duration,
    originalName: m.originalName,
    url: `/api/media/${m.id}`,
    createdAt: m.createdAt.toISOString(),
  };
}

type Sniffed = { kind: "IMAGE" | "VIDEO"; mime: string; ext: string };

/** Detect the real file type from its first bytes. Never trust the browser's content-type or file name. */
export function sniff(buf: Uint8Array): Sniffed | null {
  const b = buf;
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "IMAGE", mime: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { kind: "IMAGE", mime: "image/png", ext: "png" };
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { kind: "IMAGE", mime: "image/gif", ext: "gif" };
  // ISO base media: bytes 4..8 are "ftyp"
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "qt  ") return { kind: "VIDEO", mime: "video/quicktime", ext: "mov" };
    if (/^(isom|iso\d|mp4\d|avc1|M4V |mp41|mp42|dash|3gp\d|MSNV)/.test(brand)) return { kind: "VIDEO", mime: "video/mp4", ext: "mp4" };
  }
  return null;
}

function indexOf(buf: Buffer, tag: string, from = 0) {
  return buf.indexOf(tag, from, "latin1");
}

/** Reads duration and frame size from an MP4/MOV header (moov/mvhd + tkhd). Best effort. */
export function probeVideo(buf: Buffer): {
  duration: number | null;
  width: number | null;
  height: number | null;
} {
  let duration: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  try {
    const mv = indexOf(buf, "mvhd");
    if (mv > 0) {
      const p = mv + 4;
      const version = buf[p];
      const timescale = version === 1 ? buf.readUInt32BE(p + 20) : buf.readUInt32BE(p + 12);
      const dur = version === 1 ? Number(buf.readBigUInt64BE(p + 24)) : buf.readUInt32BE(p + 16);
      if (timescale > 0) duration = Math.round((dur / timescale) * 100) / 100;
    }
    let from = 0;
    for (let i = 0; i < 8; i++) {
      const tk = indexOf(buf, "tkhd", from);
      if (tk < 0) break;
      const p = tk + 4;
      const off = buf[p] === 1 ? 88 : 76;
      const w = buf.readUInt32BE(p + off) / 65536;
      const h = buf.readUInt32BE(p + off + 4) / 65536;
      if (w > 0 && h > 0) {
        width = Math.round(w);
        height = Math.round(h);
        break;
      }
      from = tk + 4;
    }
  } catch {
    // Unusual container layout: leave unknowns as null.
  }
  return { duration, width, height };
}

export type ProbeResult =
  | {
      ok: true;
      kind: "IMAGE" | "VIDEO";
      mime: string;
      ext: string;
      width: number | null;
      height: number | null;
      duration: number | null;
    }
  | { ok: false; error: string };

export function inspectUpload(buf: Buffer): ProbeResult {
  const t = sniff(buf);
  if (!t)
    return {
      ok: false,
      error: "Unsupported file. Upload a JPEG, PNG or GIF image, or an MP4/MOV video.",
    };

  if (t.kind === "IMAGE") {
    if (buf.length > UPLOAD_LIMITS.imageMaxBytes) return { ok: false, error: "Images must be 8 MB or smaller." };
    let dims: { width?: number; height?: number };
    try {
      dims = imageSize(buf);
    } catch {
      return {
        ok: false,
        error: "This image file is damaged or can't be read.",
      };
    }
    const { width = 0, height = 0 } = dims;
    if (width < UPLOAD_LIMITS.imageMinSide || height < UPLOAD_LIMITS.imageMinSide) {
      return {
        ok: false,
        error: `Image is ${width}×${height}px; it must be at least ${UPLOAD_LIMITS.imageMinSide}px on each side.`,
      };
    }
    if (width > UPLOAD_LIMITS.imageMaxSide || height > UPLOAD_LIMITS.imageMaxSide) {
      return {
        ok: false,
        error: `Image is ${width}×${height}px; the maximum is ${UPLOAD_LIMITS.imageMaxSide}px on each side.`,
      };
    }
    return { ok: true, ...t, width, height, duration: null };
  }

  if (buf.length > UPLOAD_LIMITS.videoMaxBytes) return { ok: false, error: "Videos must be 200 MB or smaller." };
  const v = probeVideo(buf);
  if (v.duration !== null && v.duration <= 0) return { ok: false, error: "This video has no playable content." };
  return { ok: true, ...t, ...v };
}
