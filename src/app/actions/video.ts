"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { generateOnce, rateLimited } from "@/lib/ai";
import { startVideo } from "@/lib/video/engine";
import { startReference } from "@/lib/video/reference";
import { startMediaTool, type AudioInput, type EditInput } from "@/lib/video/tools";
import {
  CAPTION_STYLES,
  FONTS,
  FORMATS,
  GRADES,
  LANGUAGES,
  MOTIONS,
  MUSIC_MOODS,
  SKILLS,
  TEMPLATES,
  TEXT_ANIMS,
  TRANSITIONS,
  VISUAL_SOURCES,
  type VideoInput,
} from "@/lib/video/catalog";
import type { Prisma } from "@/generated/prisma/client";

const PAGE = "/dashboard/video";
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Colours must look like #RRGGBB");
const ids = <T extends { id: string }>(list: readonly T[]) => list.map((x) => x.id) as [string, ...string[]];
const enumOf = (list: readonly string[]) => z.enum(list as [string, ...string[]]);

const themeSchema = z.object({
  name: z.string().trim().max(60),
  bg: z.tuple([color, color]),
  accent: color,
  text: color,
  font: enumOf(ids(FONTS)),
  captionStyle: enumOf(ids(CAPTION_STYLES)),
  captionPos: z.enum(["bottom", "middle", "top"]),
  textAnim: enumOf(ids(TEXT_ANIMS)),
  transition: enumOf(TRANSITIONS),
  motion: enumOf(ids(MOTIONS)),
  grade: enumOf(ids(GRADES)),
  grain: z.boolean(),
  vignette: z.boolean(),
  letterbox: z.boolean(),
  glitch: z.boolean(),
  glow: z.boolean(),
  progressBar: z.boolean(),
  whoosh: z.boolean(),
  music: enumOf(ids(MUSIC_MOODS)),
  musicVolume: z.number().int().min(0).max(100),
  watermark: z.string().trim().max(40),
});

const videoSchema = z.object({
  topic: z.string().trim().min(5, "Describe what the video is about.").max(3000),
  script: z.string().trim().max(8000).optional(),
  cta: z.string().trim().max(200).optional(),
  language: enumOf(LANGUAGES),
  templateId: z.string().max(40),
  format: enumOf(ids(FORMATS)),
  seconds: z.number().int().min(10).max(180),
  source: enumOf(ids(VISUAL_SOURCES)),
  videoModel: z
    .string()
    .max(300)
    .regex(/^(gateway|key):[\w./:-]+$/)
    .optional()
    .or(z.literal("")),
  scriptModel: z.string().max(300).optional(),
  voice: z.enum(["default", "espeak", "none"]),
  theme: themeSchema,
  skillId: z.string().max(40),
  titleCard: z.boolean(),
  libraryMediaIds: z.array(z.string().max(40)).max(12).optional(),
  artStyle: z.string().trim().max(600).optional(),
  characterMediaId: z.string().max(40).optional().or(z.literal("")),
});

export type VideoState = { ok: true; id: string } | { ok: false; error: string } | undefined;

async function runningJobs(userId: string) {
  return prisma.creativeJob.count({ where: { userId, status: { notIn: ["DONE", "FAILED"] } } });
}
function firstIssue(e: z.ZodError) {
  const i = e.issues[0];
  return i ? `${i.path.join(".") ? `${i.path.join(".")}: ` : ""}${i.message}` : "Invalid input.";
}

/** Video Studio: creates a video job from the wizard (sent as JSON in "payload"). */
export async function createVideo(_prev: VideoState, formData: FormData): Promise<VideoState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, error: "Invalid request." };
  }
  const p = videoSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: firstIssue(p.error) };
  const d = p.data;
  if ((d.source === "ai-video" || d.source === "ai-image-video") && !d.videoModel) return { ok: false, error: "Choose a video model." };
  if (d.source === "library" && !d.libraryMediaIds?.length) return { ok: false, error: "Choose at least one photo or video from your library." };
  if (await runningJobs(user.id) >= 3) return { ok: false, error: "You already have 3 videos being made. Wait for one to finish." };

  // Template and skill: built-in or the user's own presets (snapshotted into the job).
  let structure = TEMPLATES.find((t) => t.id === d.templateId)?.structure;
  let skill: { name: string; instructions: string } | undefined = SKILLS.find((s) => s.id === d.skillId);
  const presets = await prisma.videoPreset.findMany({ where: { userId: user.id, id: { in: [d.templateId, d.skillId] } } });
  for (const pr of presets) {
    const data = pr.data as { structure?: string; instructions?: string };
    if (pr.kind === "template" && pr.id === d.templateId) structure = data.structure;
    if (pr.kind === "skill" && pr.id === d.skillId) skill = { name: pr.name, instructions: String(data.instructions ?? "") };
  }
  if (d.characterMediaId && !(await prisma.media.count({ where: { id: d.characterMediaId, userId: user.id, kind: "IMAGE" } })))
    return { ok: false, error: "The character picture was deleted. Pick another one." };
  if (d.libraryMediaIds?.length) {
    const owned = await prisma.media.count({ where: { userId: user.id, id: { in: d.libraryMediaIds } } });
    if (owned !== new Set(d.libraryMediaIds).size) return { ok: false, error: "Some chosen media were deleted." };
  }
  const input: VideoInput = {
    topic: d.topic,
    script: d.script || undefined,
    cta: d.cta || undefined,
    language: d.language,
    templateId: d.templateId,
    structure: structure || "A hook, then the main points one per scene, then a call to action.",
    format: d.format as VideoInput["format"],
    seconds: d.seconds,
    source: d.source as VideoInput["source"],
    videoModel: d.videoModel || undefined,
    scriptModel: d.scriptModel || undefined,
    voice: d.voice,
    theme: d.theme as VideoInput["theme"],
    skill: skill ?? { name: "Clear", instructions: "Clear, engaging and concise." },
    titleCard: d.titleCard,
    libraryMediaIds: d.libraryMediaIds,
    artStyle: d.artStyle || undefined,
    characterMediaId: d.characterMediaId || undefined,
  };
  try {
    const job = await prisma.creativeJob.create({
      data: { userId: user.id, type: "video", title: d.topic.slice(0, 120), input: input as unknown as Prisma.InputJsonValue },
    });
    await startVideo(job.id);
    revalidatePath(PAGE);
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

// ─── Editor & audio tools ─────────────────────────────────────────────────

const editSchema = z.object({
  mediaId: z.string().min(1, "Choose a video.").max(40),
  trimStart: z.number().min(0).max(36000),
  trimEnd: z.number().min(0).max(36000),
  speed: z.number().min(0.25).max(4),
  reverse: z.boolean(),
  reframe: z.enum(["keep", "9:16", "16:9", "1:1", "4:5"]),
  fill: z.enum(["blur", "crop", "color"]),
  grade: enumOf(ids(GRADES)),
  grain: z.boolean(),
  vignette: z.boolean(),
  glitch: z.boolean(),
  glow: z.boolean(),
  letterbox: z.boolean(),
  fade: z.boolean(),
  text: z.string().trim().max(200),
  textPos: z.enum(["top", "middle", "bottom"]),
  watermark: z.string().trim().max(40),
  font: enumOf(ids(FONTS)),
  accent: color,
  bg: color,
  keepAudio: z.boolean(),
  denoise: z.boolean(),
  normalize: z.boolean(),
  music: enumOf(ids(MUSIC_MOODS)),
  musicVolume: z.number().int().min(0).max(100),
  captions: enumOf(ids(CAPTION_STYLES)),
  captionPos: z.enum(["bottom", "middle", "top"]),
});

const audioSchema = z.object({
  mode: z.enum(["clean", "tts", "music", "sfx"]),
  mediaId: z.string().max(40).optional(),
  text: z.string().max(4000).optional(),
  prompt: z.string().max(450).optional(),
  mood: enumOf(ids(MUSIC_MOODS)).optional(),
  seconds: z.number().min(1).max(300),
  voice: z.enum(["default", "espeak"]),
  denoise: z.boolean(),
  enhance: z.boolean(),
  normalize: z.boolean(),
  removeSilence: z.boolean(),
  speed: z.number().min(0.5).max(2),
  pitch: z.number().int().min(-12).max(12),
  bass: z.boolean(),
  reverb: z.boolean(),
  musicBed: enumOf(ids(MUSIC_MOODS)),
  musicVolume: z.number().int().min(0).max(100),
  output: z.enum(["audiogram", "video"]),
  visual: z.enum(["waves", "bars", "spectrum"]),
  title: z.string().trim().max(120),
  format: enumOf(ids(FORMATS)),
  accent: color,
  bg: z.tuple([color, color]),
  font: enumOf(ids(FONTS)),
});

async function startTool(userId: string, type: "vedit" | "audio", title: string, input: EditInput | AudioInput): Promise<VideoState> {
  if ((await runningJobs(userId)) >= 3) return { ok: false, error: "You already have 3 jobs running. Wait for one to finish." };
  if ("mediaId" in input && input.mediaId && !(await prisma.media.findFirst({ where: { id: input.mediaId, userId } })))
    return { ok: false, error: "That file was deleted." };
  try {
    const job = await prisma.creativeJob.create({ data: { userId, type, title: title.slice(0, 120), input: input as unknown as Prisma.InputJsonValue } });
    await startMediaTool(job.id);
    revalidatePath(PAGE);
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function createEdit(_prev: VideoState, formData: FormData): Promise<VideoState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, error: "Invalid request." };
  }
  const p = editSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: firstIssue(p.error) };
  const media = await prisma.media.findFirst({ where: { id: p.data.mediaId, userId: user.id } });
  return startTool(user.id, "vedit", `Edit: ${media?.originalName ?? "video"}`, { tool: "edit", ...(p.data as Omit<EditInput, "tool">) });
}

export async function createAudio(_prev: VideoState, formData: FormData): Promise<VideoState> {
  const user = await requireUser();
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, error: "Invalid request." };
  }
  const p = audioSchema.safeParse(raw);
  if (!p.success) return { ok: false, error: firstIssue(p.error) };
  const d = p.data;
  if (d.mode === "clean" && !d.mediaId) return { ok: false, error: "Choose a video." };
  if (d.mode === "tts" && !d.text?.trim()) return { ok: false, error: "Write the text to speak." };
  if (d.mode === "sfx" && !d.prompt?.trim()) return { ok: false, error: "Describe the sound effect." };
  const title = d.title || { clean: "Audio clean-up", tts: "Voiceover", music: `${d.mood ?? "lofi"} music`, sfx: "Sound effect" }[d.mode];
  return startTool(user.id, "audio", title, { tool: "audio", ...(d as Omit<AudioInput, "tool">) });
}

// ─── Presets: my themes, templates and skills ─────────────────────────────

const templatePreset = z.object({
  name: z.string().trim().min(2).max(60),
  emoji: z.string().max(8),
  description: z.string().trim().max(160),
  structure: z.string().trim().min(10, "Describe the structure.").max(1500),
  format: enumOf(ids(FORMATS)),
  seconds: z.number().int().min(10).max(180),
  source: enumOf(ids(VISUAL_SOURCES)),
  themeId: z.string().max(40),
  skillId: z.string().max(40),
  placeholder: z.string().max(200),
  titleCard: z.boolean(),
});
const skillPreset = z.object({ name: z.string().trim().min(2).max(60), emoji: z.string().max(8), instructions: z.string().trim().min(10).max(1500) });

export type PresetState = { ok: true; id: string; message: string } | { ok: false; error: string } | undefined;

export async function savePreset(_prev: PresetState, formData: FormData): Promise<PresetState> {
  const user = await requireUser();
  const kind = String(formData.get("kind") ?? "");
  let raw: unknown;
  try {
    raw = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { ok: false, error: "Invalid request." };
  }
  const schema = kind === "theme" ? themeSchema.extend({ name: z.string().trim().min(2, "Name your theme.").max(60) }) : kind === "template" ? templatePreset : kind === "skill" ? skillPreset : null;
  if (!schema) return { ok: false, error: "Unknown preset type." };
  const p = schema.safeParse(raw);
  if (!p.success) return { ok: false, error: firstIssue(p.error) };
  if ((await prisma.videoPreset.count({ where: { userId: user.id, kind } })) >= 50) return { ok: false, error: "You can save up to 50 of each." };
  const name = (p.data as { name: string }).name;
  const row = await prisma.videoPreset.create({ data: { userId: user.id, kind, name, data: p.data as Prisma.InputJsonValue } });
  revalidatePath(PAGE);
  return { ok: true, id: row.id, message: `Saved “${name}”.` };
}

export async function deletePreset(formData: FormData) {
  const user = await requireUser();
  await prisma.videoPreset.deleteMany({ where: { id: String(formData.get("id") ?? ""), userId: user.id } });
  revalidatePath(PAGE);
}

/** AI writes a new skill (writing style) from a short description and saves it. */
export async function generateSkill(_prev: PresetState, formData: FormData): Promise<PresetState> {
  const user = await requireUser();
  if (rateLimited(user.id)) return { ok: false, error: "Too many AI requests. Wait a minute and try again." };
  const brief = String(formData.get("brief") ?? "")
    .trim()
    .slice(0, 500);
  if (brief.length < 4) return { ok: false, error: "Describe the style you want." };
  try {
    const answer = await generateOnce({
      userId: user.id,
      tag: "video-skill",
      maxOutputTokens: 700,
      system: "You design reusable writing-style instructions for an AI video scriptwriter. Reply with JSON only.",
      prompt: `Create a writing style ("skill") for short social videos based on: ${brief}
Return {"name":"2-4 word name","emoji":"one emoji","instructions":"3-5 sentences telling the scriptwriter exactly how to write hooks, narration, pacing, vocabulary and the call to action in this style"}`,
    });
    const m = answer.match(/\{[\s\S]*\}/);
    const parsed = skillPreset.safeParse(m ? JSON.parse(m[0]) : null);
    if (!parsed.success) return { ok: false, error: "The AI didn't return a usable skill. Try again." };
    if ((await prisma.videoPreset.count({ where: { userId: user.id, kind: "skill" } })) >= 50) return { ok: false, error: "You can save up to 50 skills." };
    const row = await prisma.videoPreset.create({ data: { userId: user.id, kind: "skill", name: parsed.data.name, data: parsed.data } });
    revalidatePath(PAGE);
    return { ok: true, id: row.id, message: `Created skill “${parsed.data.name}”.` };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

/** Makes a theme + template from a video the user likes (vision analysis of its frames). */
export async function templateFromReference(_prev: PresetState, formData: FormData): Promise<PresetState> {
  const user = await requireUser();
  const mediaId = String(formData.get("mediaId") ?? "");
  const name = String(formData.get("name") ?? "").trim().slice(0, 60);
  const notes = String(formData.get("notes") ?? "").trim().slice(0, 400);
  const media = await prisma.media.findFirst({ where: { id: mediaId, userId: user.id, kind: "VIDEO", NOT: { mime: { startsWith: "audio/" } } } });
  if (!media) return { ok: false, error: "Choose the reference video (upload it to your library first)." };
  if ((media.duration ?? 0) > 600) return { ok: false, error: "Use a reference of 10 minutes or less." };
  if ((await prisma.videoPreset.count({ where: { userId: user.id, kind: "template" } })) >= 50) return { ok: false, error: "You can save up to 50 templates." };
  if (await prisma.creativeJob.count({ where: { userId: user.id, type: "tref", status: { notIn: ["DONE", "FAILED"] } } })) return { ok: false, error: "A reference video is already being analysed." };
  try {
    const job = await prisma.creativeJob.create({
      data: { userId: user.id, type: "tref", title: `Template from ${media.originalName}`.slice(0, 200), input: { mediaId: media.id, name, notes } },
    });
    await startReference(job.id);
    revalidatePath(PAGE);
    return { ok: true, id: job.id, message: "Analysing the video… the template appears here in about a minute." };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function deleteVideoJob(formData: FormData) {
  const user = await requireUser();
  await prisma.creativeJob.deleteMany({ where: { id: String(formData.get("id") ?? ""), userId: user.id, type: { in: ["video", "vedit", "audio", "series", "tref"] } } });
  revalidatePath(PAGE);
}
