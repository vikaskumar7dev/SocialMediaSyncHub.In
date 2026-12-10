import "server-only";
import { generateText } from "ai";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { generateOnce } from "@/lib/ai";
import { modelFor } from "@/lib/ai-models";
import { getSandbox } from "@/lib/media-sandbox";
import { readMediaAsBlob } from "@/lib/media";
import { errorMessage } from "@/lib/meta/graph";
import { withFallback } from "@/lib/model-health";
import { transcriber } from "@/lib/clips/engine";
import type { ProviderId } from "@/lib/ai-catalog";
import type { Prisma } from "@/generated/prisma/client";
import { CAPTION_STYLES, FONTS, GRADES, LANGUAGES, MOTIONS, MUSIC_MOODS, TEXT_ANIMS, THEMES, TRANSITIONS, VISUAL_SOURCES, type VideoTheme } from "./catalog";
import { sh } from "./engine";

/**
 * "Make a template from this video": the user shares an animation/story video they like. We measure it in the
 * sandbox (length, shape, cut pace, colours, brightness), pull 8 frames and the speech, and a vision model
 * describes its look (art style, colour grade, camera motion, caption style, pacing, structure). The result is
 * saved as the user's own theme + template, ready in Create video and Story series.
 * Without a working vision model it still works from the measurements and transcript (text-only).
 */

export type RefInput = { mediaId: string; name?: string; notes?: string };
export type RefOutput = {
  stats?: RefStats;
  transcript?: string;
  model?: string;
  analysis?: Record<string, unknown>;
  themeId?: string;
  templateId?: string;
  notes?: string[];
};
type RefStats = {
  duration: number;
  width: number;
  height: number;
  cuts: number;
  avgShot: number;
  brightness: number;
  saturation: number;
  colors: string[];
  hasAudio: boolean;
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const dirOf = (id: string) => `/vercel/sandbox/tref/${id}`;
const FRAMES = 8;

async function patch(id: string, data: { status?: string; progress?: number; message?: string; error?: string; finishedAt?: Date }, out?: Partial<RefOutput>) {
  let output: RefOutput | undefined;
  if (out) output = { ...(((await prisma.creativeJob.findUniqueOrThrow({ where: { id } })).output as RefOutput | null) ?? {}), ...out };
  await prisma.creativeJob.update({ where: { id }, data: { ...data, ...(output ? { output: output as unknown as Prisma.InputJsonValue } : {}) } });
}

/** Measures the video: shape, length, cut pace, average colours, brightness and saturation. */
async function measure(dir: string, file: string): Promise<RefStats> {
  const r = await sh(
    `cd ${q(dir)} && ffprobe -v error -select_streams v:0 -show_entries stream=width,height -show_entries format=duration -of default=nw=1 ${q(file)} && (ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 ${q(file)} | head -1 | sed 's/^/audio=/') ; ` +
      `echo cuts=$(ffmpeg -hide_banner -i ${q(file)} -an -vf "scale=320:-2,select='gt(scene,0.32)',showinfo" -f null - 2>&1 | grep -c pts_time) ; ` +
      `ffmpeg -hide_banner -loglevel error -i ${q(file)} -an -vf "fps=1,scale=160:-2,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=y.txt,metadata=print:key=lavfi.signalstats.SATAVG:file=s.txt" -f null - ; ` +
      `echo y=$(grep -o 'YAVG=[0-9.]*' y.txt | cut -d= -f2 | awk '{s+=$1;n++} END {if(n) print s/n; else print 0}') ; ` +
      `echo s=$(grep -o 'SATAVG=[0-9.]*' s.txt | cut -d= -f2 | awk '{s+=$1;n++} END {if(n) print s/n; else print 0}') ; ` +
      `ffmpeg -hide_banner -loglevel error -i ${q(file)} -an -vf "fps=6/$(ffprobe -v error -show_entries format=duration -of csv=p=0 ${q(file)}),scale=1:1:flags=area" -f rawvideo -pix_fmt rgb24 - | od -An -tx1 -v | tr -s ' ' '\\n' | grep -v '^$' | paste - - - | head -6 | tr -d '\\t ' | sed 's/^/c=/'`,
    280_000,
  );
  const kv = (k: string) =>
    r.out
      .split("\n")
      .find((l) => l.startsWith(`${k}=`))
      ?.slice(k.length + 1)
      .trim() ?? "";
  const duration = Number(kv("duration")) || 0;
  const cuts = Number(kv("cuts")) || 0;
  return {
    duration,
    width: Number(kv("width")) || 0,
    height: Number(kv("height")) || 0,
    cuts,
    avgShot: +(duration / (cuts + 1)).toFixed(1),
    brightness: Math.round(((Number(kv("y")) || 0) / 255) * 100),
    saturation: Math.round(((Number(kv("s")) || 0) / 128) * 100),
    colors: r.out
      .split("\n")
      .filter((l) => l.startsWith("c="))
      .map((l) => `#${l.slice(2, 8).toUpperCase()}`)
      .filter((c) => /^#[0-9A-F]{6}$/.test(c)),
    hasAudio: /^audio=/m.test(r.out),
  };
}

const VISION =
  /^(gemini-(1\.5|2|2\.5|3|4)[\w.-]*(flash|pro)(?!.*(image|tts|audio|live|embedding))|gpt-4o(?!.*(audio|realtime|transcribe|tts|search))|gpt-4\.1|gpt-5(?!.*(audio|realtime))|o4-mini|claude-)/i;

/** Vision models on the user's keys, fast ones first. */
export async function visionCandidates(userId: string) {
  const keys = await prisma.aiProviderKey.findMany({ where: { userId, provider: { in: ["google", "openai", "anthropic"] } }, orderBy: { createdAt: "asc" } });
  const out: { ref: string; keyId: string; label: string; provider: string; apiKey: string; model: string; baseUrl: string | null }[] = [];
  for (const k of keys) {
    const models = ((k.models as string[] | null) ?? []).filter((m) => VISION.test(m) && !/preview|exp|\d{4}-\d{2}-\d{2}/.test(m));
    const ranked = [...models.filter((m) => /flash|mini|haiku|lite/i.test(m)), ...models.filter((m) => !/flash|mini|haiku|lite/i.test(m))].slice(0, 3);
    for (const m of ranked) out.push({ ref: `key:${k.id}:${m}`, keyId: k.id, label: m, provider: k.provider, apiKey: k.keyEnc, model: m, baseUrl: k.baseUrl });
  }
  return out;
}

const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : d);

function promptFor(stats: RefStats, transcript: string, notes: string) {
  return `Analyse this reference video so we can make new videos in the same style. ${notes ? `The user says: "${notes.slice(0, 400)}". ` : ""}
Measurements: ${stats.duration.toFixed(0)} s, ${stats.width}x${stats.height}, ${stats.cuts} scene cuts (a new shot every ~${stats.avgShot} s), brightness ${stats.brightness}/100, saturation ${stats.saturation}/100, average colours ${stats.colors.join(" ")}.
${transcript ? `Speech (first part): "${transcript.slice(0, 2500)}"` : "No speech was transcribed."}
Reply with JSON only:
{"name":"2-4 word template name","emoji":"one emoji","description":"one sentence, max 150 chars",
"artStyle":"one English paragraph (max 70 words) precise enough for an image model to reproduce the look: medium, rendering, palette, lighting, character design, camera framing",
"structure":"how the video is built scene by scene (hook, pacing, ending), max 60 words",
"placeholder":"an example topic for a new video in this style",
"language":"${LANGUAGES.join("|")}",
"source":"${VISUAL_SOURCES.filter((s) => s.id !== "library")
    .map((s) => s.id)
    .join("|")}",
"bg":["#RRGGBB","#RRGGBB"],"accent":"#RRGGBB","text":"#RRGGBB",
"font":"${FONTS.map((f) => f.id).join("|")}",
"captionStyle":"${CAPTION_STYLES.map((c) => c.id).join("|")}","captionPos":"bottom|middle|top",
"textAnim":"${TEXT_ANIMS.map((t) => t.id).join("|")}","transition":"${TRANSITIONS.join("|")}",
"motion":"${MOTIONS.map((m) => m.id).join("|")}","grade":"${GRADES.map((g) => g.id).join("|")}",
"grain":bool,"vignette":bool,"letterbox":bool,"glitch":bool,"glow":bool,"progressBar":bool,"whoosh":bool,
"music":"${MUSIC_MOODS.map((m) => m.id).join("|")}","musicVolume":5-40,"titleCard":bool}`;
}

export async function runReference(id: string, opts: { vision?: boolean } = {}) {
  const j = await prisma.creativeJob.findUniqueOrThrow({ where: { id } });
  const i = j.input as RefInput;
  const dir = dirOf(id);
  const notes: string[] = [];
  try {
    const media = await prisma.media.findFirst({ where: { id: i.mediaId, userId: j.userId, kind: "VIDEO" } });
    if (!media || media.mime.startsWith("audio/")) throw new Error("Choose a video from your library.");
    await patch(id, { status: "ANALYZING", progress: 10, message: "Measuring the video…" });
    const sbx = await getSandbox();
    await sh(`rm -rf ${q(dir)} && mkdir -p ${q(dir)}`);
    const file = `ref.${media.ext}`;
    await sbx.writeFiles([{ path: `${dir}/${file}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
    const stats = await measure(dir, file);
    if (!stats.duration) throw new Error("Couldn't read that video.");
    await patch(id, { progress: 30, message: "Taking frames…" }, { stats });
    const fr = await sh(
      `cd ${q(dir)} && for k in $(seq 0 ${FRAMES - 1}); do ffmpeg -hide_banner -loglevel error -y -ss $(awk "BEGIN{print ${stats.duration} * ($k + 0.5) / ${FRAMES}}") -i ${q(file)} -frames:v 1 -vf "scale='if(gt(iw,ih),768,-2)':'if(gt(iw,ih),-2,768)'" -q:v 4 f$k.jpg; done; ls f*.jpg`,
      200_000,
    );
    const frames: Buffer[] = [];
    for (const name of fr.out.split("\n").filter((l) => l.endsWith(".jpg"))) {
      const b = await sbx.readFileToBuffer({ path: `${dir}/${name.trim()}` });
      if (b?.length) frames.push(b);
    }

    // Speech (optional): what the narration sounds like helps the structure and language.
    let transcript = "";
    const t = stats.hasAudio ? await transcriber(j.userId) : null;
    if (t) {
      await patch(id, { progress: 45, message: "Listening to the narration…" });
      const a = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i ${q(file)} -t 300 -vn -ac 1 -ar 16000 -b:a 32k a.mp3`, 120_000);
      const audio = a.code === 0 ? await sbx.readFileToBuffer({ path: `${dir}/a.mp3` }) : null;
      if (audio?.length) {
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }), "a.mp3");
        form.set("model", t.models[0]);
        const res = await fetch(t.url, { method: "POST", headers: { Authorization: `Bearer ${t.apiKey}` }, body: form }).catch(() => null);
        if (res?.ok) transcript = String(((await res.json().catch(() => ({}))) as { text?: string }).text ?? "").trim();
      }
    }

    await patch(id, { progress: 60, message: "Studying the style…" }, { transcript: transcript.slice(0, 4000) });
    const prompt = promptFor(stats, transcript, i.notes ?? "");
    let answer = "";
    let model = "";
    const cands = frames.length && opts.vision !== false ? await visionCandidates(j.userId) : [];
    if (cands.length) {
      try {
        const r = await withFallback(
          j.userId,
          "vision",
          cands,
          async (c) =>
            (
              await generateText({
                model: modelFor(c.provider as ProviderId, decrypt(c.apiKey), c.model, c.baseUrl),
                maxOutputTokens: 4000,
                maxRetries: 1,
                messages: [
                  {
                    role: "user",
                    content: [
                      { type: "text", text: `${prompt}\n\nThe ${frames.length} images are frames from start to end.` },
                      ...frames.map((f) => ({ type: "image" as const, image: f, mediaType: "image/jpeg" })),
                    ],
                  },
                ],
              })
            ).text,
          { max: 4 },
        );
        answer = r.value;
        model = r.used.label;
      } catch (e) {
        notes.push(`No vision model could look at the frames (${errorMessage(e).slice(0, 200)}). The template was made from the measurements and speech only.`);
      }
    } else notes.push("No vision model (Gemini, GPT-4o/5 or Claude key) is connected, so the template was made from the measurements and speech only.");
    if (!answer) {
      answer = await generateOnce({
        userId: j.userId,
        tag: "video-reference",
        maxOutputTokens: 3000,
        system: "You are a motion designer. Reply with JSON only.",
        prompt,
      });
      model = model || "text only";
    }
    const m = answer.replace(/```(?:json)?/gi, "").match(/\{[\s\S]*\}/);
    const a = (m ? JSON.parse(m[0]) : null) as Record<string, unknown> | null;
    if (!a) throw new Error("The AI's style analysis wasn't readable. Try again.");

    // Save the theme and template as the user's presets.
    const base = THEMES.find((x) => x.id === "storybook") ?? THEMES[0];
    const vertical = stats.height >= stats.width;
    const name = (i.name?.trim() || String(a.name ?? "").trim() || "My reference style").slice(0, 60);
    const theme: VideoTheme = {
      ...base,
      name,
      bg: [hex((a.bg as unknown[])?.[0], stats.colors[0] ?? base.bg[0]), hex((a.bg as unknown[])?.[1], stats.colors[1] ?? base.bg[1])],
      accent: hex(a.accent, base.accent),
      text: hex(a.text, "#FFFFFF"),
      font: pick(
        a.font,
        FONTS.map((f) => f.id),
        base.font,
      ),
      captionStyle: pick(
        a.captionStyle,
        CAPTION_STYLES.map((c) => c.id),
        "pill",
      ),
      captionPos: pick(a.captionPos, ["bottom", "middle", "top"] as const, "bottom"),
      textAnim: pick(
        a.textAnim,
        TEXT_ANIMS.map((t2) => t2.id),
        "fade",
      ),
      transition: pick(a.transition, TRANSITIONS, stats.avgShot < 2 ? "mixed" : "fade"),
      motion: pick(
        a.motion,
        MOTIONS.map((x) => x.id),
        "auto",
      ),
      grade: pick(
        a.grade,
        GRADES.map((g) => g.id),
        "none",
      ),
      grain: a.grain === true,
      vignette: a.vignette === true,
      letterbox: a.letterbox === true,
      glitch: a.glitch === true,
      glow: a.glow === true,
      progressBar: a.progressBar === true,
      whoosh: a.whoosh === true,
      music: pick(
        a.music,
        MUSIC_MOODS.map((x) => x.id),
        "cinematic",
      ),
      musicVolume: Math.max(5, Math.min(40, Math.round(Number(a.musicVolume) || 16))),
      watermark: "",
    };
    const themeRow = await prisma.videoPreset.create({ data: { userId: j.userId, kind: "theme", name, data: theme as unknown as Prisma.InputJsonValue } });
    const seconds = Math.max(15, Math.min(180, Math.round(stats.duration / 5) * 5 || 60));
    const template = {
      name,
      emoji: typeof a.emoji === "string" ? a.emoji.slice(0, 8) : "🎞️",
      description: String(a.description ?? "Made from your reference video.").slice(0, 160),
      structure: String(a.structure ?? "Hook, then the story scene by scene, then a cliffhanger.").slice(0, 1500),
      format: vertical ? (stats.height / Math.max(1, stats.width) > 1.5 ? "9:16" : "4:5") : stats.width / Math.max(1, stats.height) > 1.5 ? "16:9" : "1:1",
      seconds,
      source: pick(
        a.source,
        VISUAL_SOURCES.filter((s) => s.id !== "library").map((s) => s.id),
        "ai-image",
      ),
      themeId: themeRow.id,
      skillId: "series-episode",
      placeholder: String(a.placeholder ?? "").slice(0, 200),
      titleCard: a.titleCard === true,
      artStyle: String(a.artStyle ?? "").slice(0, 600) || undefined,
      language: pick(a.language, LANGUAGES, "English"),
      reference: { mediaId: media.id, jobId: id },
    };
    const templateRow = await prisma.videoPreset.create({
      data: { userId: j.userId, kind: "template", name, data: template as unknown as Prisma.InputJsonValue },
    });
    await patch(
      id,
      { status: "DONE", progress: 100, message: `Template “${name}” saved`, finishedAt: new Date() },
      { model, analysis: a, themeId: themeRow.id, templateId: templateRow.id, notes },
    );
  } catch (e) {
    await patch(id, { status: "FAILED", error: errorMessage(e).slice(0, 1000), message: "Failed", finishedAt: new Date() }, { notes });
  } finally {
    await sh(`rm -rf ${q(dir)}`).catch(() => undefined);
  }
}

export async function startReference(id: string) {
  try {
    const [{ start }, { referenceTemplateWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/create-video")]);
    const run = await start(referenceTemplateWorkflow, [id]);
    await prisma.creativeJob.update({ where: { id }, data: { workflowRunId: run.runId } });
  } catch (e) {
    console.warn("[reference] workflow unavailable, running inline:", errorMessage(e));
    void runReference(id);
  }
}
