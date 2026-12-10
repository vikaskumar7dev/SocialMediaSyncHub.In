import "server-only";
import { prisma } from "@/lib/db";
import { generateOnce } from "@/lib/ai";
import { generateImage, speakToSandbox } from "@/lib/ai-media";
import { getSandbox, runInSandbox } from "@/lib/media-sandbox";
import { readMediaAsBlob } from "@/lib/media";
import { errorMessage } from "@/lib/meta/graph";
import { saveGeneratedMedia } from "@/lib/creative/engine";
import type { Prisma } from "@/generated/prisma/client";
import { fontFamily, formatSize, type VideoInput, type VideoScene, type SceneLayout } from "./catalog";
import {
  FPS,
  TRANSITION_SECONDS,
  WHOOSH_GRAPH,
  captionsAss,
  scriptFont,
  needsShaping,
  textRenderer,
  cleanText,
  effectsChain,
  fcolor,
  layoutScene,
  motionBackground,
  motionFilter,
  musicGraph,
  sceneMotion,
  timeWords,
  transitionAt,
  wrap,
  type TimedWord,
} from "./fx";
import { findStockClip, findStockPicture, generateVideoClipWithFallback } from "./providers";

/**
 * Video Studio engine. A durable workflow (src/workflows/create-video.ts) runs these stages; each is idempotent:
 *   plan → visual(i) → voice(i) → timing (+ generated music) → renderScene(i) → assemble
 * Everything heavy runs with ffmpeg in the media sandbox.
 */

export type Visual = { kind: "motion" | "image" | "video"; file?: string; credit?: string; stockId?: string };
export type VideoOutput = {
  title?: string;
  caption?: string;
  hashtags?: string;
  scenes?: VideoScene[];
  visuals?: (Visual | null)[];
  /** Voiceover length per scene in seconds (0 = none). */
  voice?: (number | null)[];
  durations?: number[];
  starts?: number[];
  total?: number;
  music?: boolean;
  parts?: (boolean | null)[];
  mediaId?: string;
  notes?: string[];
  credits?: string[];
  /** Fixed look of the recurring characters + art style, repeated in every image/video prompt. */
  bible?: string;
  /** Character reference image in the job folder (ref.img), or false when there is none. */
  ref?: boolean;
  /** Story-series parts: where each narrated scene sits in the recording (seconds from the part start). */
  audioScenes?: { start: number; end: number }[];
  /** Index of the end-card (cliffhanger) scene, when there is one. */
  hookIndex?: number;
};

type Timed = { text: string; start: number; end: number };

/** Breaks sentences longer than ~7 s into ~5 s pieces at word timings (preferring punctuation), so long narration still gets several scenes. */
function splitLong(sentences: Timed[], words: Timed[]): Timed[] {
  const out: Timed[] = [];
  for (const s of sentences) {
    const ws = words.filter((w) => w.start >= s.start - 0.05 && w.end <= s.end + 0.05);
    if (s.end - s.start <= 7 || ws.length < 6) {
      out.push(s);
      continue;
    }
    let cur: Timed[] = [];
    for (const w of ws) {
      cur.push(w);
      const len = w.end - cur[0].start;
      if ((len >= 5 && /[,.!?;:।]$/.test(w.text)) || len >= 6.5) {
        out.push({ text: cur.map((x) => x.text).join(" "), start: cur[0].start, end: w.end });
        cur = [];
      }
    }
    if (cur.length) out.push({ text: cur.map((x) => x.text).join(" "), start: cur[0].start, end: s.end });
  }
  return out;
}

/** Groups a part's sentences into `n` scenes of similar length (scene cuts always fall between sentences). */
function groupSentences(all: Timed[], wanted: number) {
  const sentences = all.filter((x) => x.text.trim());
  const n = Math.max(1, Math.min(wanted, sentences.length));
  const total = sentences.length ? sentences[sentences.length - 1].end : 0;
  const groups: { text: string; start: number; end: number }[] = [];
  let cur: { text: string[]; start: number; end: number } | null = null;
  sentences.forEach((s, k) => {
    if (!cur) cur = { text: [], start: groups.length ? s.start : 0, end: s.end };
    cur.text.push(s.text);
    cur.end = s.end;
    const target = (total * (groups.length + 1)) / n;
    const left = sentences.length - k - 1;
    const need = n - groups.length - 1;
    if ((cur.end >= target && left >= need) || left === need) {
      groups.push({ text: cur.text.join(" "), start: cur.start, end: cur.end });
      cur = null;
    }
  });
  if (cur) groups.push({ text: (cur as { text: string[] }).text.join(" "), start: (cur as { start: number }).start, end: (cur as { end: number }).end });
  return groups.filter((g) => g.text.trim());
}

const AI_SOURCES = ["ai-image", "ai-image-video", "ai-video"];

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
export const videoDir = (id: string) => `/vercel/sandbox/videos/${id}`;
const LAYOUTS: SceneLayout[] = ["title", "bullets", "stat", "quote", "cta", "text"];

async function job(id: string) {
  return prisma.creativeJob.findUniqueOrThrow({ where: { id } });
}
async function patch(id: string, data: { status?: string; progress?: number; message?: string; error?: string; finishedAt?: Date }, out?: Partial<VideoOutput>) {
  let output: VideoOutput | undefined;
  if (out) output = { ...(((await job(id)).output as VideoOutput | null) ?? {}), ...out };
  await prisma.creativeJob.update({ where: { id }, data: { ...data, ...(output ? { output: output as unknown as Prisma.InputJsonValue } : {}) } });
}
async function note(id: string, text: string) {
  const o = ((await job(id)).output as VideoOutput | null) ?? {};
  await patch(id, {}, { notes: [...(o.notes ?? []), text.slice(0, 300)] });
}
export async function sh(script: string, timeoutMs = 280_000) {
  return runInSandbox(script, { timeoutMs });
}
const lastErr = (e: string) =>
  e
    .split("\n")
    .filter((l) => l.trim())
    .slice(-2)
    .join(" ")
    .slice(0, 300);

export async function failVideo(id: string, error: string) {
  await patch(id, { status: "FAILED", error: error.slice(0, 1000), message: "Failed", finishedAt: new Date() });
  await sh(`rm -rf ${q(videoDir(id))}`).catch(() => undefined);
}
const live = async (id: string) => {
  const j = await job(id);
  return j.status === "FAILED" || j.status === "DONE" ? null : j;
};

function parseJson<T>(text: string): T | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}

type PlanJson = { title?: string; caption?: string; hashtags?: string | string[]; characters?: string; scenes?: Partial<VideoScene>[] };

/**
 * Reads the script JSON even when the model wrapped it in a code fence or ran out of tokens mid-way:
 * every complete scene object before the cut is kept, and the top-level strings are picked out one by one.
 */
function parsePlan(text: string): PlanJson | null {
  const clean = text.replace(/```(?:json)?/gi, "").trim();
  const whole = parseJson<PlanJson>(clean);
  if (whole?.scenes?.length) return whole;
  const at = clean.search(/"scenes"\s*:\s*\[/);
  if (at < 0) return whole;
  const scenes: Partial<VideoScene>[] = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let k = clean.indexOf("[", at) + 1; k < clean.length; k++) {
    const c = clean[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") {
      if (depth === 0) start = k;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          scenes.push(JSON.parse(clean.slice(start, k + 1)) as Partial<VideoScene>);
        } catch {
          // skip a broken scene
        }
        start = -1;
      }
    } else if (c === "]" && depth === 0) break;
  }
  const field = (name: string) => {
    const f = clean.match(new RegExp(String.raw`"${name}"\s*:\s*"((?:[^"\\]|\\.)*)"`));
    if (!f) return undefined;
    try {
      return JSON.parse(`"${f[1]}"`) as string;
    } catch {
      return f[1];
    }
  };
  return { title: field("title"), caption: field("caption"), hashtags: field("hashtags"), characters: field("characters"), scenes };
}

// ─── 1. Plan (script + on-screen text + visual prompts) ───────────────────

export function sceneCountFor(i: Pick<VideoInput, "seconds" | "source" | "libraryMediaIds">) {
  if (i.source === "library" && i.libraryMediaIds?.length) return Math.max(2, Math.min(12, i.libraryMediaIds.length));
  const clips = i.source === "ai-video" || i.source === "ai-image-video";
  return Math.max(3, Math.min(clips ? 6 : 12, Math.round(i.seconds / (clips ? 6 : 5))));
}

export async function planVideo(id: string): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput | null) ?? {};
  if (out.scenes?.length) return true;
  const i = j.input as VideoInput;
  try {
    await patch(id, { status: "PLANNING", progress: 4, message: "Writing the script…" });
    // Story-series part: the narration is the user's recording, so scenes are cut from its sentences.
    const fixed = i.audio ? groupSentences(splitLong(i.audio.sentences, i.audio.words), sceneCountFor({ ...i, seconds: i.audio.end - i.audio.start })) : null;
    const n = fixed ? fixed.length : sceneCountFor(i);
    const words = Math.round((i.seconds / n) * 2.4);
    // Room for every scene (non-Latin scripts take more tokens) plus a thinking model's reasoning.
    const budget = Math.min(32_000, 4000 + n * 700);
    const system =
      "You are a senior short-form video producer and scriptwriter. You plan videos scene by scene: spoken narration, on-screen text and a visual for each scene. Reply with JSON only, no markdown.";
    const prompt = `Make a ${i.seconds}-second ${i.format} video.
Topic / brief: ${i.topic}
${
  fixed
    ? `The narration is already recorded and fixed. Use exactly these ${n} scenes in this order and copy each "narration" exactly:\n${fixed.map((g, k) => `Scene ${k + 1} narration: ${g.text}`).join("\n").slice(0, 9000)}\n`
    : i.script
      ? `Use this script (split it into scenes, keep its wording):\n${i.script.slice(0, 6000)}\n`
      : ""
}Language: ${i.language}. Write "narration", "headline", "sub" and "bullets" in ${i.language}${
        /^(Hindi|Marathi)$/.test(i.language) ? " written in Devanagari script (देवनागरी), never in Latin letters, even if the brief is in English" : i.language === "Hinglish" ? " (Hindi words in Latin letters, like Instagram captions)" : ""
      }. Always write "visual", "search"${AI_SOURCES.includes(i.source) ? ' and "characters"' : ""} in English (they are prompts for image models).
Structure: ${i.structure}
Writing style: ${i.skill.name}. ${i.skill.instructions}
${i.cta ? `Call to action: ${i.cta}\n` : ""}Use exactly ${n} scenes. Each narration is about ${words} spoken words. Never invent prices, dates, statistics or facts that aren't in the brief.
For every scene give:
- "narration": what the voiceover says
- "headline": on-screen text, max 7 words
- "sub": optional supporting line, max 12 words
- "layout": one of ${LAYOUTS.join(", ")}
- "bullets": up to 3 short bullet strings (only for layout bullets)
- "stat": a short number or label like "#3" or "70%" (only for layout stat, and only numbers from the brief or list positions)
- "visual": a detailed prompt for an image/video of this scene (subject, action, setting, camera, lighting, style); no text in the image
- "search": 2-4 English keywords to find stock footage for this scene
${
  AI_SOURCES.includes(i.source)
    ? `Also give "characters": one English paragraph that fixes how every recurring character looks (name, age, build, face/hair or animal head, exact outfit and colours) plus the setting${i.artStyle ? " (the art style is added separately, don't repeat it)" : " and art style"}. It is pasted into every image prompt, so be concrete and keep it under 120 words. Scene "visual" prompts must refer to characters by name and must not change their outfits.\n`
    : ""
}Return {"title":"short title","caption":"social caption with a hook and call to action","hashtags":"#a #b …",${AI_SOURCES.includes(i.source) ? `"characters":"…",` : ""}"scenes":[…]}`;
    const ask = (extra = "") => generateOnce({ userId: j.userId, tag: "video-studio", modelRef: i.scriptModel, maxOutputTokens: budget, system, prompt: prompt + extra });
    let answer = await ask();
    let s = parsePlan(answer);
    if ((s?.scenes?.length ?? 0) < 2) {
      // Second try, asking for tighter output (short visuals, no extra text) in case the first answer was cut off.
      await patch(id, { message: "Writing the script (second try)…" });
      answer = await ask(`

IMPORTANT: your previous answer was not valid JSON or was cut off. Reply with ONE compact JSON object only, no markdown, no comments. Keep each "visual" under 45 words.`);
      s = parsePlan(answer);
    }
    const planned = fixed
      ? // Recorded narration: keep the AI's on-screen text and visuals, but never its wording or scene count.
        fixed.map((g, k) => ({ ...(s?.scenes?.[k] ?? {}), narration: g.text }))
      : (s?.scenes ?? []);
    const scenes: VideoScene[] = planned
      .filter((x) => typeof x?.narration === "string" && x.narration.trim())
      // Never more scenes than planned: each extra scene would be another paid image or clip.
      .slice(0, Math.max(2, n))
      .map((x) => ({
        narration: String(x.narration).trim().slice(0, 600),
        headline: cleanText(String(x.headline ?? "")).slice(0, 90) || cleanText(String(x.narration)).split(" ").slice(0, 6).join(" "),
        sub: x.sub ? cleanText(String(x.sub)).slice(0, 140) : undefined,
        layout: LAYOUTS.includes(x.layout as SceneLayout) ? (x.layout as SceneLayout) : "text",
        bullets: Array.isArray(x.bullets) ? x.bullets.map((b) => cleanText(String(b)).slice(0, 80)).filter(Boolean).slice(0, 3) : undefined,
        stat: x.stat ? cleanText(String(x.stat)).slice(0, 12) : undefined,
        visual: String(x.visual ?? x.headline ?? i.topic).slice(0, 900),
        search: cleanText(String(x.search ?? "")).slice(0, 60) || i.topic.split(/\s+/).slice(0, 3).join(" "),
      }));
    let hookIndex: number | undefined;
    if (fixed && i.audio?.hook?.trim()) {
      // End card: the cliffhanger, so viewers wait for the next part.
      const last = scenes[scenes.length - 1];
      scenes.push({
        narration: i.audio.hook.trim().slice(0, 300),
        headline: cleanText(i.audio.hookLabel || "To be continued…").slice(0, 90),
        sub: cleanText(i.audio.hook).slice(0, 140),
        layout: "cta",
        visual: last?.visual ?? i.topic,
        search: last?.search ?? "",
      });
      hookIndex = scenes.length - 1;
    }
    if (scenes.length < (fixed ? 1 : 2))
      throw new Error(
        `The AI didn't return a usable script (${answer.length ? `its answer ${/\}\s*$/.test(answer.trim()) ? "wasn't valid JSON" : "was cut off"}: "${answer.slice(0, 90).replace(/\s+/g, " ")}…"` : "empty answer"}). Try again or pick another script model.`,
      );
    const hashtags = Array.isArray(s?.hashtags) ? s.hashtags.join(" ") : (s?.hashtags ?? "");
    await sh(`mkdir -p ${q(videoDir(id))}`);
    await patch(
      id,
      { progress: 12, message: `Script ready: ${scenes.length} scenes` },
      {
        title: s?.title?.slice(0, 120),
        caption: s?.caption?.slice(0, 2200),
        hashtags: hashtags.slice(0, 500),
        bible: [typeof s?.characters === "string" ? s.characters.trim() : "", i.artStyle?.trim() ?? ""].filter(Boolean).join("\nArt style: ").slice(0, 1500) || undefined,
        scenes,
        audioScenes: fixed?.map((g) => ({ start: g.start, end: g.end })),
        hookIndex,
        visuals: [],
        voice: [],
        parts: [],
        notes: [],
        credits: [],
      },
    );
    return true;
  } catch (e) {
    await failVideo(id, errorMessage(e));
    return false;
  }
}

export async function videoSceneCount(id: string) {
  return (((await job(id)).output as VideoOutput | null)?.scenes ?? []).length;
}

// ─── 2. Visuals ───────────────────────────────────────────────────────────

/**
 * The character reference image shared by every scene: the user's own picture (characterMediaId) or a
 * character sheet generated once from the bible. Cached as ref.img in the job folder.
 */
async function characterRef(id: string, userId: string, i: VideoInput, out: VideoOutput) {
  if (out.ref === false) return null;
  const sbx = await getSandbox();
  const path = `${videoDir(id)}/ref.img`;
  if (out.ref) {
    const data = await sbx.readFileToBuffer({ path }).catch(() => null);
    if (data?.length) return { data, mime: sniffMime(data) };
  }
  let data: Buffer | null = null;
  try {
    if (i.characterMediaId) {
      const media = await prisma.media.findFirst({ where: { id: i.characterMediaId, userId, kind: "IMAGE" } });
      if (!media) throw new Error("the character picture was deleted");
      data = Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer());
    } else if (out.bible) {
      await patch(id, { message: "Designing the characters…" });
      const sheet = await generateImage(
        userId,
        `Character reference sheet: every recurring character standing side by side, full body, neutral pose, plain light background, clearly visible outfits.\n${out.bible}`,
        "16:9",
      );
      data = sheet.data;
    }
  } catch (e) {
    await note(id, `Character reference: ${errorMessage(e)}. Scenes use the text description only.`);
  }
  if (data?.length) await sbx.writeFiles([{ path, content: data }]);
  await patch(id, {}, { ref: !!data?.length });
  return data?.length ? { data, mime: sniffMime(data) } : null;
}

const sniffMime = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? "image/jpeg" : b[0] === 0x52 && b[1] === 0x49 ? "image/webp" : "image/png");

/**
 * A stock visual for a scene. Illustrated: a drawn/painted picture first (closest to AI art), then a clip.
 * Otherwise a stock clip first, then a picture. Pictures get the same camera motion as AI images.
 */
async function stockVisual(userId: string, i: VideoInput, scene: VideoScene, index: number, dir: string, out: VideoOutput, illustrated: boolean): Promise<Visual> {
  const used = new Set((out.visuals ?? []).map((v) => v?.stockId).filter(Boolean) as string[]);
  const queries = [...new Set([scene.search, scene.search.split(" ").slice(0, 2).join(" "), i.topic.replace(/[^\x20-\x7e]+/g, " ").trim().split(/\s+/).slice(0, 3).join(" ")])].filter(
    (x) => x.trim().length > 1,
  );
  const clip = async (): Promise<Visual | null> => {
    for (const s of queries) {
      const c = await findStockClip(userId, s, i.format, used);
      if (!c) continue;
      const r = await sh(`cd ${q(dir)} && curl -fsSL --max-time 150 --max-filesize 157286400 -o scene${index}.mp4 ${q(c.url)}`, 180_000);
      if (r.code !== 0) continue;
      return { kind: "video", file: `scene${index}.mp4`, credit: c.credit, stockId: c.id };
    }
    return null;
  };
  const picture = async (): Promise<Visual | null> => {
    for (const s of queries) {
      const p = await findStockPicture(userId, s, i.format, used, illustrated);
      if (!p) continue;
      // Download, then shrink huge originals so camera motion stays fast.
      const r = await sh(
        `cd ${q(dir)} && curl -fsSL --max-time 60 --max-filesize 31457280 -A "SocialMediaSyncHub/1.0" -o stock${index}.src ${q(p.url)} && ffmpeg -hide_banner -loglevel error -y -i stock${index}.src -frames:v 1 -vf "scale='min(2160,iw)':-2" -q:v 3 scene${index}.jpg && rm -f stock${index}.src`,
        120_000,
      );
      if (r.code !== 0) {
        used.add(p.id);
        continue;
      }
      return { kind: "image", file: `scene${index}.jpg`, credit: p.credit, stockId: p.id };
    }
    return null;
  };
  const v = illustrated ? ((await picture()) ?? (await clip())) : ((await clip()) ?? (await picture()));
  if (!v) throw new Error("No stock picture or footage matched this scene.");
  return v;
}

export async function sceneVisual(id: string, index: number): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput) ?? {};
  if (out.visuals?.[index]) return true;
  const i = j.input as VideoInput;
  const scene = out.scenes![index];
  const total = out.scenes!.length;
  const dir = videoDir(id);
  await patch(id, { status: "VISUALS", progress: 12 + Math.round((index / total) * 38), message: `Scene ${index + 1}/${total}: visuals…` });

  let visual: Visual = { kind: "motion" };
  // The end card reuses the previous scene's picture (no extra paid image).
  if (index === out.hookIndex && index > 0 && out.visuals?.[index - 1]) {
    const visuals = [...(out.visuals ?? [])];
    visuals[index] = { ...out.visuals[index - 1]!, credit: undefined };
    await patch(id, {}, { visuals });
    return true;
  }
  const sbx = await getSandbox();
  const style = i.artStyle?.trim() || `${i.theme.name} style${i.theme.grade !== "none" ? `, ${i.theme.grade} colour grade` : ""}`;
  const aspect = i.format === "4:5" ? "4:5" : i.format;
  const prompt = `${out.bible ? `Characters and look (keep exactly the same in every scene): ${out.bible}\n\n` : ""}Scene: ${scene.visual}\nStyle: ${style}.`;
  try {
    if (i.source === "ai-image" || i.source === "ai-image-video") {
      const ref = await characterRef(id, j.userId, i, out);
      const img = await generateImage(j.userId, prompt, aspect, { refs: ref ? [ref] : [] });
      await sbx.writeFiles([{ path: `${dir}/scene${index}.img`, content: img.data }]);
      visual = { kind: "image", file: `scene${index}.img` };
      if (i.source === "ai-image-video" && i.videoModel) {
        try {
          // Start frame at the video model's size (Sora requires an exact match; the others accept it).
          const sz = i.format === "16:9" ? "1280:720" : "720:1280";
          const r = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i scene${index}.img -vf "scale=${sz}:force_original_aspect_ratio=increase,crop=${sz}" -q:v 3 start${index}.jpg`, 60_000);
          if (r.code !== 0) throw new Error(lastErr(r.err));
          const start = await sbx.readFileToBuffer({ path: `${dir}/start${index}.jpg` });
          const made = await generateVideoClipWithFallback(j.userId, i.videoModel, `${scene.visual}. Animate this picture: natural movement, keep the characters exactly as they are. ${style}. No text on screen.`, i.format, i.seconds / total, start ? { data: start, mime: "image/jpeg" } : undefined);
          if (made.ref !== i.videoModel) await note(id, `Scene ${index + 1}: animated with ${made.label} (${made.errors.join("; ")}).`);
          await sbx.writeFiles([{ path: `${dir}/scene${index}.mp4`, content: made.clip }]);
          visual = { kind: "video", file: `scene${index}.mp4` };
        } catch (e) {
          await note(id, `Scene ${index + 1}: animation failed (${errorMessage(e)}). Used the still image with camera motion.`);
        }
      }
    } else if (i.source === "ai-video") {
      if (!i.videoModel) throw new Error("No video model selected.");
      const made = await generateVideoClipWithFallback(j.userId, i.videoModel, `${prompt}\nNo text on screen.`, i.format, i.seconds / total);
      if (made.ref !== i.videoModel) await note(id, `Scene ${index + 1}: made with ${made.label} (${made.errors.join("; ")}).`);
      await sbx.writeFiles([{ path: `${dir}/scene${index}.mp4`, content: made.clip }]);
      visual = { kind: "video", file: `scene${index}.mp4` };
    } else if (i.source === "stock") {
      visual = await stockVisual(j.userId, i, scene, index, dir, out, i.stockStyle === "illustration");
    } else if (i.source === "library") {
      const ids = i.libraryMediaIds ?? [];
      const media = ids.length ? await prisma.media.findFirst({ where: { id: ids[index % ids.length], userId: j.userId } }) : null;
      if (!media) throw new Error("That photo/video was deleted.");
      const file = `scene${index}.${media.kind === "VIDEO" ? "mp4" : "img"}`;
      await sbx.writeFiles([{ path: `${dir}/${file}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
      visual = { kind: media.kind === "VIDEO" ? "video" : "image", file };
    }
  } catch (e) {
    // AI pictures/video failed (often out of credit): use a stock picture or clip before falling back to graphics.
    let fallback: Visual | null = null;
    if (AI_SOURCES.includes(i.source)) {
      fallback = await stockVisual(j.userId, i, scene, index, dir, out, true).catch(() => null);
    }
    if (fallback) {
      await note(id, `Scene ${index + 1}: ${errorMessage(e)} Used a stock ${fallback.kind === "video" ? "clip" : "picture"} instead.`);
      visual = fallback;
    } else {
      await note(id, `Scene ${index + 1}: ${errorMessage(e)} Used motion graphics instead.`);
      visual = { kind: "motion" };
    }
  }
  const fresh = (await job(id)).output as VideoOutput;
  const visuals = [...(fresh.visuals ?? [])];
  visuals[index] = visual;
  await patch(id, {}, { visuals, credits: visual.credit ? [...new Set([...(fresh.credits ?? []), visual.credit])] : fresh.credits });
  return true;
}

// ─── 3. Voiceover ─────────────────────────────────────────────────────────

export async function sceneVoice(id: string, index: number): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput) ?? {};
  if (typeof out.voice?.[index] === "number") return true;
  const i = j.input as VideoInput;
  const total = out.scenes!.length;
  let len = 0;
  // Story-series parts already have their narration (the user's recording); only the end card is spoken.
  const recorded = !!i.audio && index !== out.hookIndex;
  if (i.voice !== "none" && !recorded) {
    await patch(id, { status: "VOICE", progress: 50 + Math.round((index / total) * 15), message: `Scene ${index + 1}/${total}: voiceover…` });
    const file = `${videoDir(id)}/voice${index}.mp3`;
    try {
      const ok = await speakToSandbox(j.userId, cleanText(out.scenes![index].narration), file, i.voice === "espeak" ? "espeak" : undefined);
      if (ok) {
        const p = await sh(`ffprobe -v error -show_entries format=duration -of csv=p=0 ${q(file)}`);
        len = Math.max(0, Number(p.out) || 0);
      } else if (index === 0) {
        await note(id, "No voice model is chosen under AI → Models & keys, so there's no voiceover. Pick one there, or choose the free voice.");
      }
    } catch (e) {
      await note(id, `Scene ${index + 1} voice: ${errorMessage(e)}`);
    }
  }
  const fresh = (await job(id)).output as VideoOutput;
  const voice = [...(fresh.voice ?? [])];
  voice[index] = len;
  await patch(id, {}, { voice });
  return true;
}

// ─── 4. Timing + generated music ──────────────────────────────────────────

export async function videoTiming(id: string): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput) ?? {};
  if (out.durations?.length) return true;
  const i = j.input as VideoInput;
  const scenes = out.scenes!;
  try {
    // Scene length: its voiceover plus a breath; without voice, a share of the target length weighted by words.
    const words = scenes.map((s) => s.narration.split(/\s+/).length);
    const wsum = words.reduce((a, b) => a + b, 0) || 1;
    let durations = scenes.map((s, k) => {
      const v = out.voice?.[k] ?? 0;
      const d = v > 0 ? v + 0.5 : Math.max(2.6, (i.seconds * words[k]) / wsum);
      return +Math.min(20, Math.max(2.2, d)).toFixed(2);
    });
    if (i.audio && out.audioScenes?.length) {
      // Recorded narration: each scene lasts until the next one's first sentence; the last runs to the part's end.
      const partLen = i.audio.end - i.audio.start;
      const a = out.audioScenes;
      durations = scenes.map((_, k) => {
        if (k === out.hookIndex) return +Math.max(3.5, (out.voice?.[k] ?? 0) + 1).toFixed(2);
        const from = k === 0 ? 0 : a[k].start;
        const to = k + 1 < a.length ? a[k + 1].start : partLen;
        return +Math.max(1, to - from).toFixed(2);
      });
      await patch(id, { status: "VOICE", progress: 64, message: "Cutting the story audio…" });
      const media = await prisma.media.findFirst({ where: { id: i.audio.mediaId, userId: j.userId } });
      if (!media) throw new Error("The story audio was deleted.");
      const dir = videoDir(id);
      const sbx = await getSandbox();
      await sbx.writeFiles([{ path: `${dir}/story.src`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
      const r = await sh(
        `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -ss ${i.audio.start.toFixed(2)} -to ${i.audio.end.toFixed(2)} -i story.src -vn -ac 2 -ar 44100 story.wav && rm -f story.src`,
        200_000,
      );
      if (r.code !== 0) throw new Error(`Story audio: ${lastErr(r.err)}`);
    }
    const starts: number[] = [];
    durations.reduce((acc, d, k) => ((starts[k] = +acc.toFixed(2)), acc + d), 0);
    const total = +durations.reduce((a, b) => a + b, 0).toFixed(2);
    let music = false;
    if (i.theme.music !== "none") {
      await patch(id, { status: "MUSIC", progress: 66, message: "Composing the music…" });
      const dir = videoDir(id);
      const sbx = await getSandbox();
      await sbx.writeFiles([{ path: `${dir}/music.txt`, content: Buffer.from(musicGraph(i.theme.music, total + 0.5)) }]);
      const r = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex music.txt -map '[m]' -c:a pcm_s16le music.wav`, 200_000);
      if (r.code === 0) music = true;
      else await note(id, `Music: ${lastErr(r.err)}`);
    }
    await patch(id, { progress: 70, message: `Timing: ${Math.round(total)} s` }, { durations, starts, total, music, parts: [] });
    return true;
  } catch (e) {
    await failVideo(id, errorMessage(e));
    return false;
  }
}

// ─── 5. Render each scene ─────────────────────────────────────────────────

async function fontFile(dir: string, pattern: string) {
  // Linked under a fixed name so the filter graph never has to quote a font path (FreeType ignores the extension).
  const r = await sh(`cd ${q(dir)} && F=$(fc-match -f '%{file}' ${q(pattern)}) && ln -sf "$F" font.ttf && echo "$F"`);
  return r.code === 0 && r.out ? `${dir}/font.ttf` : "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
}

export async function renderScene(id: string, index: number): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput) ?? {};
  if (out.parts?.[index]) return true;
  const i = j.input as VideoInput;
  const scenes = out.scenes!;
  const n = scenes.length;
  const scene = scenes[index];
  const theme = i.theme;
  const { w: W, h: H } = formatSize(i.format);
  const dir = videoDir(id);
  try {
    await patch(id, { status: "RENDERING", progress: 70 + Math.round((index / n) * 22), message: `Rendering scene ${index + 1}/${n}…` });
    const sbx = await getSandbox();
    const sceneText = [scene.headline, scene.sub, scene.stat, ...(scene.bullets ?? []), i.theme.watermark].filter(Boolean).join(" ");
    const fontPattern = scriptFont(sceneText, theme.font);
    const font = await fontFile(dir, fontPattern);
    // Hindi and other complex scripts are drawn by libass (shaped), Latin text by drawtext.
    const tr = textRenderer({ shaped: needsShaping(sceneText), fontFile: font, family: fontFamily(fontPattern), bold: /bold|black|heavy/i.test(fontPattern), W, H });
    const hasTransition = index < n - 1 && transitionAt(theme.transition, index) !== null;
    const L = out.durations![index] + (hasTransition ? TRANSITION_SECONDS : 0);
    const frames = Math.round(L * FPS);
    const visual = out.visuals?.[index] ?? { kind: "motion" };

    const textFiles: { path: string; content: Buffer }[] = [];
    const files = (name: string, text: string) => {
      const p = `${dir}/s${index}_${name}.txt`;
      textFiles.push({ path: p, content: Buffer.from(text) });
      return p;
    };

    let input: string;
    let baseChain: string;
    const overlays: string[] = [];
    if (visual.kind === "motion") {
      input = `-f lavfi -i ${q(motionBackground(theme, W, H, L, index))}`;
      baseChain = "setsar=1";
      overlays.push(...layoutScene(scene, theme, W, H, font, files, tr));
    } else {
      input = visual.kind === "image" ? `-i ${q(visual.file!)}` : `-stream_loop -1 -i ${q(visual.file!)}`;
      baseChain = `${visual.kind === "video" ? `fps=${FPS},` : ""}${motionFilter(sceneMotion(theme.motion, index), W, H, frames, visual.kind === "image")}`;
      const base = Math.min(W, H);
      if (index === 0 && i.titleCard && scene.headline) {
        // Title card: the hook in a bold box near the top for the first scene.
        const size = Math.round(base * 0.07);
        wrap(scene.headline, W * 0.8, size, theme.font, 3).forEach((ln, k) => {
          const f = tr.draw(
            { file: tr.shaped ? "" : files(`title${k}`, ln), size, color: fcolor(theme.bg[0]), y: Math.round(H * 0.14 + k * size * 1.6), start: 0.15 + k * 0.1, boxColor: fcolor(theme.accent, 0.95) },
            ln,
            theme.textAnim === "typewriter" ? "fade" : theme.textAnim,
          );
          if (f) overlays.push(f);
        });
      } else if (scene.layout === "cta" || (scene.layout === "stat" && scene.stat)) {
        const size = Math.round(base * (scene.layout === "stat" ? 0.16 : 0.07));
        const label = scene.layout === "stat" ? scene.stat! : scene.headline;
        wrap(label, W * 0.8, size, theme.font, 3).forEach((ln, k) => {
          const f = tr.draw(
            { file: tr.shaped ? "" : files(`ov${k}`, ln), size, color: fcolor(theme.text), y: Math.round(H * 0.3 + k * size * 1.5), start: 0.2 + k * 0.1, boxColor: "black@0.45" },
            ln,
            theme.textAnim === "typewriter" ? "fade" : theme.textAnim,
          );
          if (f) overlays.push(f);
        });
      }
    }
    const assText = tr.ass();
    if (assText) {
      textFiles.push({ path: `${dir}/text${index}.ass`, content: Buffer.from(assText) });
      overlays.push(`ass=filename=text${index}.ass:shaping=complex`);
    }
    const graph = [
      `[0:v]${baseChain}[b0]`,
      overlays.length ? `[b0]${overlays.join(",")}[b1]` : `[b0]null[b1]`,
      effectsChain(visual.kind === "motion" ? { ...theme, grade: "none" } : theme, "b1", "v"),
    ].join(";");
    await sbx.writeFiles([...textFiles, { path: `${dir}/part${index}.txt`, content: Buffer.from(graph) }]);
    const r = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y ${input} -/filter_complex part${index}.txt -map '[v]' -t ${L.toFixed(2)} -r ${FPS} -c:v libx264 -preset veryfast -crf 20 -maxrate 12M -bufsize 24M -pix_fmt yuv420p -an part${index}.mp4`,
      290_000,
    );
    if (r.code !== 0) throw new Error(`Scene ${index + 1}: ${lastErr(r.err)}`);
    const fresh = (await job(id)).output as VideoOutput;
    const parts = [...(fresh.parts ?? [])];
    parts[index] = true;
    await patch(id, {}, { parts });
    return true;
  } catch (e) {
    await failVideo(id, errorMessage(e));
    return false;
  }
}

// ─── 6. Assemble: transitions, captions, progress bar, audio mix ──────────

export async function assembleVideo(id: string): Promise<boolean> {
  const j = await live(id);
  if (!j) return false;
  const out = (j.output as VideoOutput) ?? {};
  const i = j.input as VideoInput;
  const theme = i.theme;
  const scenes = out.scenes!;
  const n = scenes.length;
  const { w: W, h: H } = formatSize(i.format);
  const dir = videoDir(id);
  const total = out.total!;
  const starts = out.starts!;
  const durations = out.durations!;
  try {
    await patch(id, { status: "RENDERING", progress: 93, message: "Putting it all together…" });
    const sbx = await getSandbox();
    const inputs: string[] = [];
    const g: string[] = [];
    for (let k = 0; k < n; k++) inputs.push(`-i part${k}.mp4`);

    // Video: xfade between scenes (offset = when the next scene starts).
    let v = "[0:v]";
    for (let k = 1; k < n; k++) {
      const tr = transitionAt(theme.transition, k - 1);
      const o = `x${k}`;
      if (tr) g.push(`${v}[${k}:v]xfade=transition=${tr}:duration=${TRANSITION_SECONDS}:offset=${starts[k].toFixed(2)}[${o}]`);
      else g.push(`${v}[${k}:v]concat=n=2:v=1:a=0[${o}]`);
      v = `[${o}]`;
    }
    const files: { path: string; content: Buffer }[] = [];
    // Captions on footage scenes (motion-graphics scenes already show their text).
    if (theme.captionStyle !== "none") {
      const words: TimedWord[] = [];
      // Story-series parts: the recording's real word timings (every scene; the captions carry the story).
      if (i.audio) words.push(...i.audio.words.filter((w) => w.end <= i.audio!.end - i.audio!.start + 0.5));
      scenes.forEach((s, k) => {
        if (i.audio && k !== out.hookIndex) return;
        if (!i.audio && (out.visuals?.[k]?.kind ?? "motion") === "motion") return;
        if (i.audio && !((out.voice?.[k] ?? 0) > 0)) return;
        const vlen = out.voice?.[k] ?? 0;
        words.push(...timeWords(s.narration, starts[k] + 0.05, starts[k] + (vlen > 0 ? vlen : durations[k] - 0.3)));
      });
      if (words.length) {
        files.push({ path: `${dir}/captions.ass`, content: Buffer.from(captionsAss(words, theme.captionStyle, theme.captionPos, { ...theme, font: scriptFont(words.map((w) => w.text).join(" "), theme.font) }, W, H)) });
        g.push(`${v}ass=filename=captions.ass:shaping=complex[vc]`);
        v = "[vc]";
      }
    }
    if (theme.progressBar) {
      const bh = Math.max(8, Math.round(H * 0.006));
      g.push(`color=c=${fcolor(theme.accent)}:s=${W}x${bh}:d=${total.toFixed(2)}:r=${FPS}[pb]`, `${v}[pb]overlay=x='-w+w*t/${total.toFixed(2)}':y=H-h:eof_action=pass[vp]`);
      v = "[vp]";
    }
    if (theme.watermark.trim()) {
      files.push({ path: `${dir}/wm.txt`, content: Buffer.from(cleanText(theme.watermark).slice(0, 40)) });
      const size = Math.round(Math.min(W, H) * 0.032);
      g.push(
        `${v}drawtext=fontfile=${dir}/font.ttf:textfile=wm.txt:expansion=none:fontsize=${size}:fontcolor=white@0.75:x=w-text_w-${Math.round(W * 0.05)}:y=${Math.round(H * 0.05)}:shadowcolor=black@0.4:shadowy=2[vw]`,
      );
      v = "[vw]";
    }
    g.push(`${v}format=yuv420p[vout]`);

    // Audio: voiceovers at each scene start, generated music ducked under the voice, whooshes on transitions.
    let idx = n;
    const voiced: string[] = [];
    scenes.forEach((_, k) => {
      if ((out.voice?.[k] ?? 0) <= 0) return;
      inputs.push(`-i voice${k}.mp3`);
      const ms = Math.round(starts[k] * 1000 + 50);
      g.push(`[${idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=${ms}|${ms}[va${k}]`);
      voiced.push(`[va${k}]`);
      idx++;
    });
    if (i.audio) {
      // The recorded story narration from the first frame.
      inputs.push(`-i story.wav`);
      g.push(`[${idx}:a]aformat=sample_rates=44100:channel_layouts=stereo[story]`);
      voiced.unshift("[story]");
      idx++;
    }
    const mixIn: string[] = [];
    if (voiced.length) {
      g.push(`${voiced.join("")}amix=inputs=${voiced.length}:normalize=0:dropout_transition=0,apad=whole_dur=${total.toFixed(2)}[narr]`);
    }
    if (out.music) {
      inputs.push(`-i music.wav`);
      const vol = Math.max(0, Math.min(100, theme.musicVolume)) / 100;
      g.push(`[${idx}:a]volume=${(vol * 1.6).toFixed(2)}[mus]`);
      idx++;
      if (voiced.length) {
        g.push(`[narr]asplit=2[narr1][narrsc]`, `[mus][narrsc]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=400[duck]`);
        mixIn.push("[narr1]", "[duck]");
      } else mixIn.push("[mus]");
    } else if (voiced.length) mixIn.push("[narr]");
    const cuts = scenes.map((_, k) => k).filter((k) => k > 0 && transitionAt(theme.transition, k - 1));
    if (theme.whoosh && cuts.length) {
      files.push({ path: `${dir}/whoosh.txt`, content: Buffer.from(WHOOSH_GRAPH) });
      const w = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex whoosh.txt -map '[w]' whoosh.wav`).catch(() => null);
      if (w?.code === 0) {
        inputs.push(`-i whoosh.wav`);
        const labels = cuts.map((k) => `wh${k}`);
        g.push(`[${idx}:a]asplit=${cuts.length}${labels.map((l) => `[${l}s]`).join("")}`);
        cuts.forEach((k) => {
          const ms = Math.max(0, Math.round((starts[k] - 0.35) * 1000));
          g.push(`[wh${k}s]adelay=${ms}|${ms}[wh${k}]`);
        });
        mixIn.push(...labels.map((l) => `[${l}]`));
        idx++;
      }
    }
    if (mixIn.length > 1) g.push(`${mixIn.join("")}amix=inputs=${mixIn.length}:normalize=0:dropout_transition=0,loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100[aout]`);
    else if (mixIn.length === 1) g.push(`${mixIn[0]}loudnorm=I=-14:TP=-1.5:LRA=11,aresample=44100[aout]`);
    else g.push(`anullsrc=r=44100:cl=stereo,atrim=0:${total.toFixed(2)}[aout]`);

    files.push({ path: `${dir}/final.txt`, content: Buffer.from(g.join(";\n")) });
    await sbx.writeFiles(files);
    const r = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y ${inputs.join(" ")} -/filter_complex final.txt -map '[vout]' -map '[aout]' -t ${total.toFixed(2)} -r ${FPS} -c:v libx264 -preset veryfast -crf 21 -maxrate 10M -bufsize 20M -c:a aac -b:a 160k -movflags +faststart video.mp4`,
      295_000,
    );
    if (r.code !== 0) throw new Error(`Final render: ${lastErr(r.err)}`);
    const data = await sbx.readFileToBuffer({ path: `${dir}/video.mp4` });
    if (!data?.length) throw new Error("The video came out empty.");
    const media = await saveGeneratedMedia(j.userId, data, out.title || j.title || "ai-video");
    await patch(id, { status: "DONE", progress: 100, message: `Video ready (${Math.round(media.duration ?? total)} s)`, finishedAt: new Date() }, { mediaId: media.id });
    await sh(`rm -rf ${q(dir)}`).catch(() => undefined);
    return true;
  } catch (e) {
    await failVideo(id, errorMessage(e));
    return false;
  }
}

/** Starts the durable workflow, or runs the stages inline when Workflow isn't available. */
export async function startVideo(id: string) {
  try {
    const [{ start }, { createVideoWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/create-video")]);
    const run = await start(createVideoWorkflow, [id]);
    await prisma.creativeJob.update({ where: { id }, data: { workflowRunId: run.runId } });
  } catch (e) {
    console.warn("[video] workflow unavailable, running inline:", errorMessage(e));
    void runVideoInline(id);
  }
}

export async function runVideoInline(id: string) {
  if (!(await planVideo(id))) return;
  const n = await videoSceneCount(id);
  for (let k = 0; k < n; k++) await sceneVisual(id, k);
  for (let k = 0; k < n; k++) await sceneVoice(id, k);
  if (!(await videoTiming(id))) return;
  for (let k = 0; k < n; k++) if (!(await renderScene(id, k))) return;
  await assembleVideo(id);
}
