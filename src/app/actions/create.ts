"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { rateLimited } from "@/lib/ai";
import { generatePostDraft, startReel, type PostDraft, type ReelInput } from "@/lib/creative/engine";
import type { Aspect } from "@/lib/ai-media";
import type { Prisma } from "@/generated/prisma/client";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const ASPECTS: Aspect[] = ["1:1", "4:5", "9:16", "16:9"];
const PLATFORMS = ["Instagram", "Facebook", "LinkedIn", "Threads", "YouTube"];

export type PostState = { ok: true; draft: PostDraft } | { ok: false; error: string } | undefined;

export async function generatePost(_prev: PostState, formData: FormData): Promise<PostState> {
  const user = await requireUser();
  if (rateLimited(user.id)) return { ok: false, error: "Too many AI requests. Wait a minute and try again." };
  const brief = s(formData, "brief").slice(0, 1500);
  if (brief.length < 5) return { ok: false, error: "Describe what the post is about." };
  const platforms = formData
    .getAll("platforms")
    .map(String)
    .filter((p) => PLATFORMS.includes(p));
  const aspect = (ASPECTS.find((a) => a === s(formData, "aspect")) ?? "1:1") as Aspect;
  try {
    const draft = await generatePostDraft(user.id, {
      brief,
      platforms,
      tone: s(formData, "tone").slice(0, 40) || undefined,
      withImage: s(formData, "image") === "1",
      aspect,
    });
    return { ok: true, draft };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export type ReelState = { ok: true; id: string } | { ok: false; error: string } | undefined;

export async function createReel(_prev: ReelState, formData: FormData): Promise<ReelState> {
  const user = await requireUser();
  const topic = s(formData, "topic").slice(0, 1500);
  if (topic.length < 5) return { ok: false, error: "Describe what the reel is about." };
  const seconds = [15, 30, 45, 60].includes(Number(s(formData, "seconds"))) ? Number(s(formData, "seconds")) : 30;
  const running = await prisma.creativeJob.count({ where: { userId: user.id, status: { notIn: ["DONE", "FAILED"] } } });
  if (running >= 3) return { ok: false, error: "You already have 3 reels being made. Wait for one to finish." };
  const input: ReelInput = {
    topic,
    seconds,
    style: s(formData, "style").slice(0, 200) || undefined,
    tone: s(formData, "tone").slice(0, 40) || undefined,
    captions: s(formData, "captions") !== "0",
  };
  try {
    const job = await prisma.creativeJob.create({
      data: { userId: user.id, type: "reel", title: topic.slice(0, 120), input: input as unknown as Prisma.InputJsonValue },
    });
    await startReel(job.id);
    revalidatePath("/dashboard/create");
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function deleteCreativeJob(formData: FormData) {
  const user = await requireUser();
  await prisma.creativeJob.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/create");
}
