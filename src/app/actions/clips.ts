"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { startClipJob } from "@/lib/clips/engine";
import { ASPECTS, type ClipOptions } from "@/lib/clips/types";
import type { Prisma } from "@/generated/prisma/client";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string, min: number, max: number, def: number) => {
  const v = Number(fd.get(k));
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def;
};

/** Streaming-site page links can't be downloaded (and doing so would break those sites' terms). */
function pageLinkProblem(url: string) {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "Enter a valid link.";
  }
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host))
    return "YouTube page links can't be downloaded. For your own videos: YouTube Studio → Content → ⋮ → Download, then upload the file here.";
  if (/(^|\.)(tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|vimeo\.com)$/.test(host))
    return "That's a page link, not a video file. Download your video from that app, then upload it here, or use a direct link to an .mp4/.mov file.";
  return null;
}

export type ClipFormState = { ok?: boolean; error?: string; id?: string } | undefined;

export async function createClipJob(_prev: ClipFormState, formData: FormData): Promise<ClipFormState> {
  const user = await requireUser();
  const url = s(formData, "url");
  const mediaId = s(formData, "mediaId");
  if (!url && !mediaId) return { ok: false, error: "Upload a video or paste a video link." };

  let title = s(formData, "title").slice(0, 200);
  if (mediaId) {
    const media = await prisma.media.findFirst({ where: { id: mediaId, userId: user.id } });
    if (!media || media.kind !== "VIDEO") return { ok: false, error: "Choose a video (not a photo)." };
    title ||= media.originalName.replace(/\.[^.]+$/, "");
  } else {
    if (!/^https?:\/\//i.test(url) || url.length > 2000) return { ok: false, error: "Enter a direct video link starting with https://" };
    const problem = pageLinkProblem(url);
    if (problem) return { ok: false, error: problem };
    let file = new URL(url).pathname.split("/").pop() || "Video";
    try {
      file = decodeURIComponent(file);
    } catch {}
    title ||= file.replace(/\.[^.]+$/, "").slice(0, 200) || "Video";
  }

  const minSeconds = n(formData, "minSeconds", 5, 170, 20);
  const options: ClipOptions = {
    count: n(formData, "count", 1, 10, 5),
    minSeconds,
    maxSeconds: Math.max(minSeconds + 5, n(formData, "maxSeconds", 10, 180, 60)),
    aspect: (ASPECTS.find((a) => a.id === s(formData, "aspect"))?.id ?? "9:16") as ClipOptions["aspect"],
    captions: s(formData, "captions") !== "0",
    focus: s(formData, "focus").slice(0, 300) || undefined,
  };

  const running = await prisma.clipJob.count({ where: { userId: user.id, status: { notIn: ["DONE", "FAILED"] } } });
  if (running >= 3) return { ok: false, error: "You already have 3 videos being clipped. Wait for one to finish." };

  try {
    const job = await prisma.clipJob.create({
      data: { userId: user.id, title, sourceUrl: mediaId ? null : url, sourceMediaId: mediaId || null, options: options as unknown as Prisma.InputJsonValue },
    });
    await startClipJob(job.id);
    revalidatePath("/dashboard/clips");
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function deleteClipJob(formData: FormData) {
  const user = await requireUser();
  await prisma.clipJob.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/clips");
}
