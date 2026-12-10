"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { startVideo } from "@/lib/video/engine";
import { partSentences, partWords, startSeries, type SeriesInput, type SeriesOutput } from "@/lib/video/series";
import { FORMATS, LANGUAGES, SKILLS, TEMPLATES, THEMES, VISUAL_SOURCES, type VideoInput } from "@/lib/video/catalog";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Story series actions: create from a long recording, review/override parts, render parts as videos,
 * and edit the recording with a prompt.
 */

const PAGE = "/dashboard/video";
export type SeriesState = { ok: true; id?: string; message?: string } | { ok: false; error: string } | undefined;

const enumOf = (list: readonly string[]) => z.enum(list as [string, ...string[]]);
const ids = <T extends { id: string }>(list: readonly T[]) => list.map((x) => x.id) as [string, ...string[]];

async function mine(userId: string, id: string) {
  const j = await prisma.creativeJob.findFirst({ where: { id, userId, type: "series" } });
  if (!j) throw new Error("Series not found.");
  return j;
}
const busy = (status: string) => status !== "DONE" && status !== "FAILED";

const createSchema = z.object({
  audioMediaId: z.string().min(1, "Upload or choose the story audio.").max(40),
  name: z.string().trim().min(1, "Name the series.").max(80),
  language: enumOf(LANGUAGES),
  partSeconds: z.number().int().min(30).max(180),
  hookStyle: z.enum(["cliffhanger", "question", "teaser"]),
  scriptModel: z.string().max(300).optional(),
});

export async function createSeries(_prev: SeriesState, formData: FormData): Promise<SeriesState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, error: "Invalid request." };
  }
  const p = createSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  const media = await prisma.media.findFirst({ where: { id: d.audioMediaId, userId: user.id, kind: "VIDEO" } });
  if (!media) return { ok: false, error: "That audio file was deleted." };
  if ((await prisma.creativeJob.count({ where: { userId: user.id, type: "series", status: { notIn: ["DONE", "FAILED"] } } })) >= 2)
    return { ok: false, error: "Two series are already being prepared. Wait for one to finish." };
  const input: SeriesInput = {
    audioMediaId: media.id,
    name: d.name,
    language: d.language,
    partSeconds: d.partSeconds,
    hookStyle: d.hookStyle,
    scriptModel: d.scriptModel || undefined,
  };
  try {
    const job = await prisma.creativeJob.create({
      data: {
        userId: user.id,
        type: "series",
        title: d.name,
        input: input as unknown as Prisma.InputJsonValue,
        output: { audioMediaId: media.id } as Prisma.InputJsonValue,
      },
    });
    await startSeries(job.id, "split");
    revalidatePath(PAGE);
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

const partSchema = z.object({
  id: z.string().max(40),
  index: z.number().int().min(0).max(200),
  title: z.string().trim().max(120),
  script: z.string().trim().max(20_000),
  subtitles: z.string().max(30_000),
  hook: z.string().trim().max(200),
});

/** Saves the user's overrides for one part (title, script, subtitles, end hook). */
export async function saveSeriesPart(_prev: SeriesState, formData: FormData): Promise<SeriesState> {
  const user = await requireUser();
  const p = partSchema.safeParse(JSON.parse(String(formData.get("payload") ?? "{}")));
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  try {
    const j = await mine(user.id, d.id);
    const out = (j.output as SeriesOutput) ?? {};
    const parts = [...(out.parts ?? [])];
    const part = parts[d.index];
    if (!part) return { ok: false, error: "Part not found." };
    const transcript = (out.sentences ?? [])
      .slice(part.first, part.last + 1)
      .map((s) => s.text)
      .join("\n");
    parts[d.index] = {
      ...part,
      title: d.title || part.title,
      script: d.script || part.script,
      subtitles: d.subtitles.trim() && d.subtitles.trim() !== transcript.trim() ? d.subtitles : undefined,
      hook: d.hook,
    };
    await prisma.creativeJob.update({ where: { id: j.id }, data: { output: { ...out, parts } as unknown as Prisma.InputJsonValue } });
    revalidatePath(`${PAGE}/${j.id}`);
    return { ok: true, message: "Saved" };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

const renderSchema = z.object({
  id: z.string().max(40),
  /** Part indexes to render (max 3 at a time). */
  parts: z.array(z.number().int().min(0).max(200)).min(1).max(3),
  templateId: z.string().max(40),
  format: enumOf(ids(FORMATS)),
  source: enumOf(ids(VISUAL_SOURCES)),
  videoModel: z
    .string()
    .max(300)
    .regex(/^(gateway|key):[\w./:-]+$/)
    .optional()
    .or(z.literal("")),
  voice: z.enum(["default", "espeak", "none"]),
  artStyle: z.string().trim().max(600).optional(),
  characterMediaId: z.string().max(40).optional().or(z.literal("")),
});

const comingSoon = (lang: string, n: number) =>
  lang === "Hindi" || lang === "Hinglish"
    ? lang === "Hindi"
      ? `भाग ${n} जल्द आ रहा है…`
      : `Part ${n} jald aa raha hai…`
    : lang === "Marathi"
      ? `भाग ${n} लवकरच…`
      : `Part ${n} coming soon…`;

/** Renders parts as videos: the recording is the voiceover, the end card shows the hook. */
export async function renderSeriesParts(_prev: SeriesState, formData: FormData): Promise<SeriesState> {
  const user = await requireUser();
  const p = renderSchema.safeParse(JSON.parse(String(formData.get("payload") ?? "{}")));
  if (!p.success) return { ok: false, error: p.error.issues[0]?.message ?? "Invalid input." };
  const d = p.data;
  if ((d.source === "ai-video" || d.source === "ai-image-video") && !d.videoModel) return { ok: false, error: "Choose a video model." };
  if (d.source === "library") return { ok: false, error: "Pick AI images, AI video, stock or motion graphics for story parts." };
  // Every image model out of credit: render with stock pictures (drawn illustrations first) instead of text slides.
  let stockNote = "";
  if (d.source === "ai-image" || d.source === "ai-image-video") {
    const { imageModelsReady } = await import("@/lib/ai-media");
    const ready = await imageModelsReady(user.id);
    if (!ready.ok) {
      d.source = "stock";
      stockNote = ` Your image models can't make pictures right now, so these parts use stock pictures and footage. ${ready.reason.replace(/^None of your image models can make pictures right now — /, "Why: ").replace(/, or switch Visuals.*$/, ".")}`;
    }
  }
  try {
    const j = await mine(user.id, d.id);
    if (busy(j.status)) return { ok: false, error: "The series is still being prepared." };
    const running = await prisma.creativeJob.count({ where: { userId: user.id, type: "video", status: { notIn: ["DONE", "FAILED"] } } });
    if (running + d.parts.length > 3) return { ok: false, error: `You can make 3 videos at a time (${running} running). Render fewer parts now.` };
    const si = j.input as SeriesInput;
    const out = (j.output as SeriesOutput) ?? {};
    // Built-in template, or one of the user's own (e.g. made from a reference video) with its theme and skill.
    const own = TEMPLATES.some((t) => t.id === d.templateId)
      ? null
      : await prisma.videoPreset.findFirst({ where: { id: d.templateId, userId: user.id, kind: "template" } });
    const template = own
      ? ({ ...(own.data as object), id: own.id, name: own.name } as (typeof TEMPLATES)[number])
      : (TEMPLATES.find((t) => t.id === d.templateId) ?? TEMPLATES[0]);
    const presetIds = [template.themeId, template.skillId].filter((x) => !THEMES.some((t) => t.id === x) && !SKILLS.some((s) => s.id === x));
    const presets = presetIds.length ? await prisma.videoPreset.findMany({ where: { userId: user.id, id: { in: presetIds } } }) : [];
    const ownTheme = presets.find((p) => p.kind === "theme" && p.id === template.themeId);
    const ownSkill = presets.find((p) => p.kind === "skill" && p.id === template.skillId);
    const theme = ownTheme
      ? ({ ...(ownTheme.data as object), name: ownTheme.name } as (typeof THEMES)[number])
      : (THEMES.find((t) => t.id === template.themeId) ?? THEMES[0]);
    const skill = ownSkill
      ? { name: ownSkill.name, instructions: String((ownSkill.data as { instructions?: string }).instructions ?? "") }
      : (SKILLS.find((s) => s.id === template.skillId) ?? SKILLS[0]);
    if (d.characterMediaId && !(await prisma.media.count({ where: { id: d.characterMediaId, userId: user.id, kind: "IMAGE" } })))
      return { ok: false, error: "The character picture was deleted." };
    const parts = [...(out.parts ?? [])];
    const made: string[] = [];
    for (const k of d.parts) {
      const part = parts[k];
      if (!part) continue;
      const isLast = k === parts.length - 1;
      const transcript = (out.sentences ?? [])
        .slice(part.first, part.last + 1)
        .map((s) => s.text)
        .join(" ");
      const input: VideoInput = {
        topic: `${si.name}, part ${k + 1}: ${part.title}. ${part.summary}${part.script !== transcript ? `\nWhat this part is about (the author's script): ${part.script.slice(0, 3000)}` : ""}`,
        language: si.language,
        templateId: template.id,
        structure: template.structure,
        format: d.format as VideoInput["format"],
        seconds: Math.round(part.end - part.start),
        source: d.source as VideoInput["source"],
        videoModel: d.videoModel || undefined,
        scriptModel: si.scriptModel,
        voice: d.voice,
        theme: { ...theme, captionStyle: theme.captionStyle === "none" ? "pill" : theme.captionStyle },
        skill: { name: skill.name, instructions: skill.instructions },
        titleCard: false,
        artStyle: d.artStyle || template.artStyle,
        stockStyle: stockNote || template.source !== "stock" ? "illustration" : "photo",
        characterMediaId: d.characterMediaId || undefined,
        audio: {
          mediaId: out.audioMediaId ?? si.audioMediaId,
          start: part.start,
          end: part.end,
          words: partWords(out, part),
          sentences: partSentences(out, part),
          hook: part.hook || undefined,
          hookLabel: isLast ? undefined : comingSoon(si.language, k + 2),
          seriesId: j.id,
          part: k,
        },
      };
      const v = await prisma.creativeJob.create({
        data: {
          userId: user.id,
          type: "video",
          title: `${si.name} · Part ${k + 1}: ${part.title}`.slice(0, 200),
          input: input as unknown as Prisma.InputJsonValue,
        },
      });
      await startVideo(v.id);
      parts[k] = { ...part, jobId: v.id };
      made.push(v.id);
    }
    await prisma.creativeJob.update({ where: { id: j.id }, data: { output: { ...out, parts } as unknown as Prisma.InputJsonValue } });
    revalidatePath(`${PAGE}/${j.id}`);
    return { ok: true, message: `Rendering ${made.length} part${made.length === 1 ? "" : "s"}…${stockNote}` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/** Edits the recording with a plain-language prompt (cuts, inserts, music…), then re-splits the story. */
export async function editSeriesAudio(_prev: SeriesState, formData: FormData): Promise<SeriesState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const prompt = String(formData.get("prompt") ?? "").trim();
  if (prompt.length < 4) return { ok: false, error: 'Describe the change, e.g. "remove 2:10–2:25 and add soft suspense music".' };
  if (prompt.length > 1500) return { ok: false, error: "Keep the request under 1,500 characters." };
  try {
    const j = await mine(user.id, id);
    if (busy(j.status)) return { ok: false, error: "Wait for the current step to finish." };
    const out = (j.output as SeriesOutput) ?? {};
    await prisma.creativeJob.update({
      where: { id },
      data: {
        status: "EDITING",
        progress: 1,
        message: "Queued",
        error: null,
        finishedAt: null,
        output: { ...out, pendingEdit: prompt } as unknown as Prisma.InputJsonValue,
      },
    });
    await startSeries(id, "edit");
    revalidatePath(`${PAGE}/${id}`);
    return { ok: true, message: "Editing the audio…" };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/** Re-splits the story with new settings, or switches back to an earlier version of the recording. */
export async function resplitSeries(_prev: SeriesState, formData: FormData): Promise<SeriesState> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const partSeconds = Math.round(Number(formData.get("partSeconds")));
  const hookStyle = String(formData.get("hookStyle") ?? "");
  const useMedia = String(formData.get("mediaId") ?? "");
  try {
    const j = await mine(user.id, id);
    if (busy(j.status)) return { ok: false, error: "Wait for the current step to finish." };
    const si = j.input as SeriesInput;
    const out = (j.output as SeriesOutput) ?? {};
    const input: SeriesInput = {
      ...si,
      partSeconds: partSeconds >= 30 && partSeconds <= 180 ? partSeconds : si.partSeconds,
      hookStyle: (["cliffhanger", "question", "teaser"] as const).find((h) => h === hookStyle) ?? si.hookStyle,
    };
    const versions = new Set([si.audioMediaId, ...(out.edits ?? []).flatMap((e) => (e.mediaId ? [e.mediaId] : []))]);
    const switching = useMedia && useMedia !== out.audioMediaId && versions.has(useMedia);
    const next: SeriesOutput = switching ? { ...out, audioMediaId: useMedia, sentences: undefined, words: undefined, parts: [] } : { ...out, parts: [] };
    await prisma.creativeJob.update({
      where: { id },
      data: {
        status: "SPLITTING",
        progress: 1,
        message: "Queued",
        error: null,
        finishedAt: null,
        input: input as unknown as Prisma.InputJsonValue,
        output: next as unknown as Prisma.InputJsonValue,
      },
    });
    await startSeries(id, "split");
    revalidatePath(`${PAGE}/${id}`);
    return { ok: true, message: switching ? "Switching the audio version…" : "Splitting again…" };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}
