import "server-only";
import { prisma } from "@/lib/db";
import { apiFetch } from "@/lib/http";
import { speakToSandbox } from "@/lib/ai-media";
import { getSandbox } from "@/lib/media-sandbox";
import { readMediaAsBlob } from "@/lib/media";
import { errorMessage } from "@/lib/meta/graph";
import { saveGeneratedMedia } from "@/lib/creative/engine";
import { transcriber } from "@/lib/clips/engine";
import type { Prisma } from "@/generated/prisma/client";
import { fontFamily, formatSize, type CaptionPos, type CaptionStyle, type Format, type Grade, type MusicMood, type VideoTheme } from "./catalog";
import { FPS, captionsAss, cleanText, effectsChain, fcolor, musicGraph, needsShaping, scriptFont, textRenderer, wrap, type TimedWord } from "./fx";
import { sh } from "./engine";
import { soundEffect } from "./providers";

/**
 * Video Studio tools on single files: the video editor and audio tools. Each job is one sandbox run
 * (CreativeJob type "vedit" or "audio"), saved back to the media library as an MP4.
 */

export type EditInput = {
  tool: "edit";
  mediaId: string;
  trimStart: number;
  trimEnd: number;
  speed: number;
  reverse: boolean;
  reframe: "keep" | Format;
  fill: "blur" | "crop" | "color";
  grade: Grade;
  grain: boolean;
  vignette: boolean;
  glitch: boolean;
  glow: boolean;
  letterbox: boolean;
  fade: boolean;
  text: string;
  textPos: "top" | "middle" | "bottom";
  watermark: string;
  font: string;
  accent: string;
  bg: string;
  keepAudio: boolean;
  denoise: boolean;
  normalize: boolean;
  music: MusicMood;
  musicVolume: number;
  captions: CaptionStyle;
  captionPos: CaptionPos;
};

export type AudioInput = {
  tool: "audio";
  mode: "clean" | "tts" | "music" | "sfx";
  mediaId?: string;
  text?: string;
  prompt?: string;
  mood?: MusicMood;
  seconds: number;
  voice: "default" | "espeak";
  denoise: boolean;
  enhance: boolean;
  normalize: boolean;
  removeSilence: boolean;
  speed: number;
  pitch: number;
  bass: boolean;
  reverb: boolean;
  musicBed: MusicMood;
  musicVolume: number;
  output: "audiogram" | "video";
  visual: "waves" | "bars" | "spectrum";
  title: string;
  format: Format;
  accent: string;
  bg: [string, string];
  font: string;
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const toolDir = (id: string) => `/vercel/sandbox/tools/${id}`;
const lastErr = (e: string) =>
  e
    .split("\n")
    .filter((l) => l.trim())
    .slice(-2)
    .join(" ")
    .slice(0, 300);

async function patch(id: string, data: { status?: string; progress?: number; message?: string; error?: string; finishedAt?: Date; output?: object }) {
  await prisma.creativeJob.update({ where: { id }, data: { ...data, output: data.output as Prisma.InputJsonValue | undefined } });
}

/** atempo only takes 0.5–2 per filter: chain them for other speeds. */
function atempo(speed: number) {
  const parts: string[] = [];
  let s = speed;
  while (s > 2) {
    parts.push("atempo=2");
    s /= 2;
  }
  while (s < 0.5) {
    parts.push("atempo=0.5");
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 0.001) parts.push(`atempo=${s.toFixed(3)}`);
  return parts;
}

async function probe(dir: string, file: string) {
  const r = await sh(`cd ${q(dir)} && ffprobe -v error -show_entries format=duration:stream=codec_type,width,height -of json ${q(file)}`);
  try {
    const j = JSON.parse(r.out) as { format?: { duration?: string }; streams?: { codec_type?: string; width?: number; height?: number }[] };
    const v = j.streams?.find((s) => s.codec_type === "video");
    return { duration: Number(j.format?.duration ?? 0), hasAudio: !!j.streams?.some((s) => s.codec_type === "audio"), w: v?.width ?? 0, h: v?.height ?? 0 };
  } catch {
    return { duration: 0, hasAudio: false, w: 0, h: 0 };
  }
}

async function copyMedia(userId: string, mediaId: string, dir: string) {
  const media = await prisma.media.findFirst({ where: { id: mediaId, userId } });
  if (!media) throw new Error("That file was deleted from your media library.");
  const sbx = await getSandbox();
  const file = `src.${media.ext}`;
  await sbx.writeFiles([{ path: `${dir}/${file}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
  return { media, file };
}

async function fontLink(dir: string, pattern: string) {
  await sh(`cd ${q(dir)} && ln -sf "$(fc-match -f '%{file}' ${q(pattern)})" font.ttf`);
  return `${dir}/font.ttf`;
}

/** Word timings from Whisper (Groq or OpenAI key). Null when no transcription key is connected. */
async function transcribeWords(userId: string, dir: string, audioFile: string): Promise<TimedWord[] | null> {
  const t = await transcriber(userId);
  if (!t) return null;
  const sbx = await getSandbox();
  const audio = await sbx.readFileToBuffer({ path: `${dir}/${audioFile}` });
  if (!audio?.length) return null;
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }), "audio.mp3");
  form.set("model", t.models[0]);
  form.set("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "word");
  form.append("timestamp_granularities[]", "segment");
  const res = await apiFetch(t.name, t.url, { method: "POST", headers: { Authorization: `Bearer ${t.apiKey}` }, body: form }, "upload");
  const body = (await res.json().catch(() => ({}))) as {
    words?: { word: string; start: number; end: number }[];
    segments?: { text: string; start: number; end: number }[];
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`Transcription failed: ${body.error?.message ?? res.status}`);
  if (body.words?.length) return body.words.map((w) => ({ text: w.word.trim(), start: w.start, end: w.end })).filter((w) => w.text);
  // No word timestamps: spread each segment's words over the segment.
  const out: TimedWord[] = [];
  for (const s of body.segments ?? []) {
    const ws = cleanText(s.text).split(" ").filter(Boolean);
    const step = (s.end - s.start) / Math.max(1, ws.length);
    ws.forEach((w, k) => out.push({ text: w, start: s.start + k * step, end: s.start + (k + 1) * step }));
  }
  return out;
}

// ─── Video editor ─────────────────────────────────────────────────────────

async function runEdit(id: string, userId: string, i: EditInput) {
  const dir = toolDir(id);
  const sbx = await getSandbox();
  const { media, file } = await copyMedia(userId, i.mediaId, dir);
  if (media.kind !== "VIDEO") throw new Error("Choose a video.");
  const info = await probe(dir, file);
  const start = Math.max(0, Math.min(i.trimStart, Math.max(0, info.duration - 1)));
  const end = i.trimEnd > start ? Math.min(i.trimEnd, info.duration) : info.duration;
  const speed = Math.max(0.25, Math.min(4, i.speed || 1));
  const outDur = (end - start) / speed;
  if (outDur > 600) throw new Error("Edits are limited to 10 minutes of output. Trim the video first.");
  if (i.reverse && end - start > 60) throw new Error("Reverse works on up to 60 seconds. Trim the video first.");

  const target = i.reframe === "keep" ? null : formatSize(i.reframe);
  const W = target?.w ?? Math.round((info.w || 1080) / 2) * 2;
  const H = target?.h ?? Math.round((info.h || 1920) / 2) * 2;
  const edPattern = scriptFont(`${i.text} ${i.watermark}`, i.font);
  const font = await fontLink(dir, edPattern);
  const g: string[] = [];
  const files: { path: string; content: Buffer }[] = [];

  let v = `[0:v]setpts=(PTS-STARTPTS)/${speed}${i.reverse ? ",reverse" : ""},fps=${FPS}`;
  if (!target) g.push(`${v},scale=${W}:${H},setsar=1[base]`);
  else if (i.fill === "crop") g.push(`${v},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[base]`);
  else if (i.fill === "color")
    g.push(`${v},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${fcolor(i.bg)},setsar=1[base]`);
  else
    g.push(
      `${v},split[fg0][bg0]`,
      `[bg0]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=30,eq=brightness=-0.08[bgb]`,
      `[fg0]scale=${W}:${H}:force_original_aspect_ratio=decrease[fg1]`,
      `[bgb][fg1]overlay=(W-w)/2:(H-h)/2,setsar=1[base]`,
    );
  v = "[base]";
  const fx = effectsChain(i, "base", "fx");
  g.push(fx);
  v = "[fx]";

  const overlays: string[] = [];
  const base = Math.min(W, H);
  // Indic/Arabic text goes through libass (HarfBuzz shaping); drawtext can't join those scripts.
  const tr = textRenderer({ shaped: needsShaping(`${i.text} ${i.watermark}`), fontFile: font, family: fontFamily(edPattern), bold: /bold|black|heavy/i.test(edPattern), W, H });
  if (i.text.trim()) {
    const size = Math.round(base * 0.065);
    const lines = wrap(i.text, W * 0.82, size, i.font, 3);
    const top = i.textPos === "top" ? H * 0.12 : i.textPos === "middle" ? (H - lines.length * size * 1.5) / 2 : H * 0.7;
    lines.forEach((ln, k) => {
      const p = `${dir}/t${k}.txt`;
      if (!tr.shaped) files.push({ path: p, content: Buffer.from(ln) });
      const f = tr.draw({ file: p, size, color: "white", y: Math.round(top + k * size * 1.5), start: 0.1 + k * 0.1, boxColor: fcolor(i.accent, 0.85) }, ln, "slide-up");
      if (f) overlays.push(f);
    });
  }
  if (i.watermark.trim() && tr.shaped) {
    const wm = cleanText(i.watermark).slice(0, 40);
    const size = Math.round(base * 0.032);
    tr.draw({ file: "", size, color: "white@0.75", y: Math.round(H * 0.05), start: 0, xOffset: Math.round(W * 0.45 - wm.length * size * 0.3) }, wm, "fade");
  } else if (i.watermark.trim()) {
    files.push({ path: `${dir}/wm.txt`, content: Buffer.from(cleanText(i.watermark).slice(0, 40)) });
    overlays.push(
      `drawtext=fontfile=${font}:textfile=wm.txt:expansion=none:fontsize=${Math.round(base * 0.032)}:fontcolor=white@0.75:x=w-text_w-${Math.round(W * 0.05)}:y=${Math.round(H * 0.05)}:shadowcolor=black@0.4:shadowy=2`,
    );
  }
  const edAss = tr.ass();
  if (edAss) {
    files.push({ path: `${dir}/text.ass`, content: Buffer.from(edAss) });
    overlays.push("ass=filename=text.ass:shaping=complex");
  }
  if (i.fade) overlays.push(`fade=t=in:d=0.5`, `fade=t=out:st=${Math.max(0, outDur - 0.6).toFixed(2)}:d=0.6`);
  if (overlays.length) {
    g.push(`${v}${overlays.join(",")}[ov]`);
    v = "[ov]";
  }

  // Audio
  const notes: string[] = [];
  const useOrig = i.keepAudio && info.hasAudio;
  let aIdx = 1;
  const inputs = [`-ss ${start.toFixed(2)} -to ${end.toFixed(2)} -i ${q(file)}`];
  if (i.captions !== "none" && info.hasAudio) {
    const ex = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -ss ${start.toFixed(2)} -to ${end.toFixed(2)} -i ${q(file)} -vn -ac 1 -ar 16000 -b:a 48k cap.mp3`,
    );
    const words = ex.code === 0 ? await transcribeWords(userId, dir, "cap.mp3").catch((e) => (notes.push(errorMessage(e)), null)) : null;
    if (!words) notes.push(words === null ? "Captions need a Groq or OpenAI key (AI → Models & keys)." : "");
    else if (words.length) {
      const scaled = words.map((w) => ({ ...w, start: w.start / speed, end: w.end / speed }));
      files.push({
        path: `${dir}/captions.ass`,
        content: Buffer.from(captionsAss(scaled, i.captions, i.captionPos, { font: scriptFont(scaled.map((w) => w.text).join(" "), i.font), accent: i.accent, text: "#FFFFFF" }, W, H)),
      });
      g.push(`${v}ass=filename=captions.ass:shaping=complex[vc]`);
      v = "[vc]";
    }
  }
  g.push(`${v}format=yuv420p[vout]`);

  const mix: string[] = [];
  if (useOrig) {
    const af = [...atempo(speed), ...(i.reverse ? ["areverse"] : []), ...(i.denoise ? ["highpass=f=70", "afftdn=nf=-25"] : [])];
    g.push(`[0:a]${af.length ? af.join(",") : "anull"},aformat=sample_rates=44100:channel_layouts=stereo[orig]`);
  }
  if (i.music !== "none") {
    files.push({ path: `${dir}/music.txt`, content: Buffer.from(musicGraph(i.music, outDur + 0.5)) });
    await sbx.writeFiles(files.splice(files.length - 1, 1));
    const m = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex music.txt -map '[m]' -c:a pcm_s16le music.wav`, 200_000);
    if (m.code === 0) {
      inputs.push("-i music.wav");
      g.push(`[${aIdx}:a]volume=${((Math.max(0, Math.min(100, i.musicVolume)) / 100) * 1.6).toFixed(2)}[mus]`);
      aIdx++;
      if (useOrig) {
        g.push(`[orig]asplit=2[o1][osc]`, `[mus][osc]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=400[duck]`);
        mix.push("[o1]", "[duck]");
      } else mix.push("[mus]");
    } else notes.push(`Music: ${lastErr(m.err)}`);
  } else if (useOrig) mix.push("[orig]");
  const norm = i.normalize ? ",loudnorm=I=-14:TP=-1.5:LRA=11" : "";
  if (mix.length > 1) g.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0:dropout_transition=0${norm},aresample=44100[aout]`);
  else if (mix.length === 1) g.push(`${mix[0]}anull${norm},aresample=44100[aout]`);
  else g.push(`anullsrc=r=44100:cl=stereo,atrim=0:${outDur.toFixed(2)}[aout]`);

  files.push({ path: `${dir}/edit.txt`, content: Buffer.from(g.join(";\n")) });
  await sbx.writeFiles(files);
  await patch(id, { progress: 45, message: "Rendering your edit…" });
  const r = await sh(
    `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y ${inputs.join(" ")} -/filter_complex edit.txt -map '[vout]' -map '[aout]' -t ${outDur.toFixed(2)} -c:v libx264 -preset veryfast -crf 21 -maxrate 10M -bufsize 20M -c:a aac -b:a 160k -movflags +faststart out.mp4`,
    295_000,
  );
  if (r.code !== 0) throw new Error(`Render failed: ${lastErr(r.err)}`);
  return { file: "out.mp4", name: `${media.originalName.replace(/\.[^.]+$/, "")} (edited)`, notes: notes.filter(Boolean) };
}

// ─── Audio tools ──────────────────────────────────────────────────────────

async function runAudio(id: string, userId: string, i: AudioInput) {
  const dir = toolDir(id);
  const sbx = await getSandbox();
  const notes: string[] = [];
  let source = "";
  let video: { file: string; w: number; h: number } | null = null;
  if (i.mode === "clean") {
    if (!i.mediaId) throw new Error("Choose a video whose audio you want to process.");
    const { media, file } = await copyMedia(userId, i.mediaId, dir);
    const info = await probe(dir, file);
    if (!info.hasAudio) throw new Error("That video has no sound.");
    if (info.duration > 900) throw new Error("Audio tools work on up to 15 minutes.");
    source = file;
    if (i.output === "video" && media.kind === "VIDEO") video = { file, w: info.w, h: info.h };
  } else if (i.mode === "tts") {
    if (!i.text?.trim()) throw new Error("Write the text to speak.");
    const ok = await speakToSandbox(userId, cleanText(i.text).slice(0, 4000), `${dir}/tts.mp3`, i.voice === "espeak" ? "espeak" : undefined);
    if (!ok) throw new Error("No voice model is chosen under AI → Models & keys. Pick one there or use the free voice.");
    source = "tts.mp3";
  } else if (i.mode === "music") {
    await sbx.writeFiles([{ path: `${dir}/gen.txt`, content: Buffer.from(musicGraph(i.mood && i.mood !== "none" ? i.mood : "lofi", Math.max(5, Math.min(300, i.seconds)))) }]);
    const m = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex gen.txt -map '[m]' -c:a pcm_s16le gen.wav`, 250_000);
    if (m.code !== 0) throw new Error(`Music: ${lastErr(m.err)}`);
    source = "gen.wav";
  } else {
    if (!i.prompt?.trim()) throw new Error("Describe the sound effect.");
    const sfx = await soundEffect(userId, i.prompt, i.seconds);
    if (!sfx) throw new Error("Sound effects need an ElevenLabs key (AI → Models & keys).");
    await sbx.writeFiles([{ path: `${dir}/sfx.mp3`, content: sfx }]);
    source = "sfx.mp3";
  }

  // Effects chain (duration-changing ones only for audio-only output).
  const fx: string[] = [];
  if (i.denoise) fx.push("highpass=f=70", "afftdn=nf=-25");
  if (i.enhance) fx.push("highpass=f=90", "equalizer=f=200:t=q:w=1:g=-2", "equalizer=f=3200:t=q:w=1:g=3", "acompressor=threshold=-18dB:ratio=3:attack=10:release=200");
  if (i.bass) fx.push("bass=g=6:f=110");
  if (i.reverb) fx.push("aecho=0.8:0.6:60|120:0.3|0.2");
  if (!video) {
    if (i.removeSilence) fx.push("silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=0.6:stop_threshold=-45dB");
    if (i.pitch) fx.push(`rubberband=pitch=${Math.pow(2, Math.max(-12, Math.min(12, i.pitch)) / 12).toFixed(4)}`);
    fx.push(...atempo(Math.max(0.5, Math.min(2, i.speed || 1))));
  }
  const pre = await sh(
    `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i ${q(source)} -vn -af ${q([...fx, "aformat=sample_rates=44100:channel_layouts=stereo"].join(","))} proc.wav`,
    250_000,
  );
  if (pre.code !== 0) throw new Error(`Audio processing failed: ${lastErr(pre.err)}`);
  const dur = (await probe(dir, "proc.wav")).duration;
  if (!dur) throw new Error("The processed audio is empty (was it all silence?).");

  // Music bed under the voice, then loudness.
  let audioFile = "proc.wav";
  if (i.musicBed !== "none" && i.mode !== "music") {
    await sbx.writeFiles([{ path: `${dir}/bed.txt`, content: Buffer.from(musicGraph(i.musicBed, dur + 0.5)) }]);
    const m = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex bed.txt -map '[m]' -c:a pcm_s16le bed.wav`, 200_000);
    if (m.code === 0) {
      const vol = ((Math.max(0, Math.min(100, i.musicVolume)) / 100) * 1.6).toFixed(2);
      const mx = await sh(
        `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i proc.wav -i bed.wav -filter_complex ${q(`[0:a]asplit=2[v1][vsc];[1:a]volume=${vol}[b];[b][vsc]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=400[d];[v1][d]amix=inputs=2:normalize=0:duration=first[m]`)} -map '[m]' mixed.wav`,
      );
      if (mx.code === 0) audioFile = "mixed.wav";
      else notes.push(`Music bed: ${lastErr(mx.err)}`);
    }
  }
  const norm = i.normalize ? "loudnorm=I=-14:TP=-1.5:LRA=11," : "";

  if (video) {
    const r = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i ${q(video.file)} -i ${audioFile} -map 0:v -map 1:a -c:v copy -af ${q(`${norm}aresample=44100`)} -c:a aac -b:a 160k -shortest -movflags +faststart out.mp4`,
      295_000,
    );
    if (r.code !== 0) throw new Error(`Render failed: ${lastErr(r.err)}`);
    return { file: "out.mp4", name: "Cleaned audio", notes };
  }

  // Audiogram: animated waveform / bars / spectrum over the theme gradient, with a title.
  const { w: W, h: H } = formatSize(i.format);
  const agPattern = scriptFont(i.title, i.font);
  const font = await fontLink(dir, agPattern);
  const agTr = textRenderer({ shaped: needsShaping(i.title), fontFile: font, family: fontFamily(agPattern), bold: /bold|black|heavy/i.test(agPattern), W, H });
  const vh = Math.round(H * 0.32);
  // Waves and bars are drawn white, then used as a mask over an accent-coloured layer (their own colour options are unreliable).
  const hv = vh - (vh % 4);
  const half = hv / 2;
  // Pad the visualiser's audio to the full length: if it ends before the colour/gradient sources, ffmpeg buffers without limit and gets killed.
  const pad = `apad=whole_dur=${(dur + 0.2).toFixed(2)},`;
  const accentLayer = (h: number) => `color=${fcolor(i.accent)}:s=${W}x${h}:d=${(dur + 0.2).toFixed(2)}:r=${FPS}`;
  const viz =
    i.visual === "bars"
      ? [
          `${accentLayer(half)}[vc]`,
          `[a1]${pad}aformat=channel_layouts=mono,aresample=11025,showfreqs=s=${W}x${half}:mode=bar:ascale=log:fscale=lin:win_size=512:overlap=0.3:averaging=2:colors=white,fps=${FPS},format=yuv420p,drawgrid=w=${Math.round(W / 54)}:h=${half}:t=${Math.max(2, Math.round(W / 180))}:c=black,format=gray[vm]`,
          `[vc][vm]alphamerge,split[vu][vd]`,
          `[vd]vflip[vdd]`,
          `[vu][vdd]vstack[wv]`,
        ]
      : i.visual === "spectrum"
        ? [`[a1]${pad}showspectrum=s=${W}x${hv}:mode=combined:color=fire:scale=log:fscale=log:start=60:stop=8000:overlap=0.85:slide=scroll,format=rgba,colorkey=0x000000:0.12:0.1,fps=${FPS}[wv]`]
        : [
            `${accentLayer(hv)}[vc]`,
            `[a1]${pad}aformat=channel_layouts=mono,showwaves=s=${W}x${hv}:mode=cline:scale=cbrt:draw=full:colors=white:rate=${FPS},format=gray[vm]`,
            `[vc][vm]alphamerge[wv]`,
          ];
  const files: { path: string; content: Buffer }[] = [];
  const overlays: string[] = [];
  if (i.title.trim()) {
    const size = Math.round(Math.min(W, H) * 0.07);
    wrap(i.title, W * 0.84, size, i.font, 3).forEach((ln, k) => {
      const p = `${dir}/t${k}.txt`;
      if (!agTr.shaped) files.push({ path: p, content: Buffer.from(ln) });
      const f = agTr.draw({ file: p, size, color: "white", y: Math.round(H * 0.16 + k * size * 1.3), start: 0.2 + k * 0.12 }, ln, "slide-up");
      if (f) overlays.push(f);
    });
  }
  const agAss = agTr.ass();
  if (agAss) {
    files.push({ path: `${dir}/title.ass`, content: Buffer.from(agAss) });
    overlays.push("ass=filename=title.ass:shaping=complex");
  }
  const g = [
    `gradients=s=${W}x${H}:c0=${fcolor(i.bg[0])}:c1=${fcolor(i.bg[1])}:x0=0:y0=0:x1=${W}:y1=${H}:d=${(dur + 0.2).toFixed(2)}:speed=0.01:r=${FPS}[bg]`,
    `[0:a]asplit=2[a1][a2]`,
    ...viz,
    `[bg][wv]overlay=0:(H-h)/2${overlays.length ? `,${overlays.join(",")}` : ""},format=yuv420p[vout]`,
    `[a2]${norm}aresample=44100[aout]`,
  ];
  files.push({ path: `${dir}/ag.txt`, content: Buffer.from(g.join(";\n")) });
  await sbx.writeFiles(files);
  const r = await sh(
    `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i ${audioFile} -/filter_complex ag.txt -map '[vout]' -map '[aout]' -t ${dur.toFixed(2)} -c:v libx264 -preset veryfast -crf 23 -maxrate 6M -bufsize 12M -c:a aac -b:a 160k -movflags +faststart out.mp4`,
    295_000,
  );
  if (r.code !== 0) throw new Error(`Render failed: ${lastErr(r.err)}`);
  return { file: "out.mp4", name: i.title.trim() || (i.mode === "music" ? `${i.mood} music` : i.mode === "sfx" ? "Sound effect" : "Audio"), notes };
}

/** Runs an editor or audio job end to end. */
export async function runMediaTool(id: string): Promise<boolean> {
  const j = await prisma.creativeJob.findUniqueOrThrow({ where: { id } });
  if (j.status === "DONE" || j.status === "FAILED") return false;
  const dir = toolDir(id);
  try {
    await patch(id, { status: "RENDERING", progress: 10, message: j.type === "audio" ? "Processing audio…" : "Preparing your video…" });
    await sh(`mkdir -p ${q(dir)}`);
    const input = j.input as unknown as EditInput | AudioInput;
    const res = input.tool === "edit" ? await runEdit(id, j.userId, input) : await runAudio(id, j.userId, input);
    const sbx = await getSandbox();
    const data = await sbx.readFileToBuffer({ path: `${dir}/${res.file}` });
    if (!data?.length) throw new Error("The output came out empty.");
    const media = await saveGeneratedMedia(j.userId, data, res.name);
    await patch(id, {
      status: "DONE",
      progress: 100,
      message: `Ready (${Math.round(media.duration ?? 0)} s)`,
      finishedAt: new Date(),
      output: { mediaId: media.id, notes: res.notes },
    });
    return true;
  } catch (e) {
    await patch(id, { status: "FAILED", error: errorMessage(e).slice(0, 1000), message: "Failed", finishedAt: new Date() });
    return false;
  } finally {
    await sh(`rm -rf ${q(dir)}`).catch(() => undefined);
  }
}

export async function startMediaTool(id: string) {
  try {
    const [{ start }, { mediaToolWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/create-video")]);
    const run = await start(mediaToolWorkflow, [id]);
    await prisma.creativeJob.update({ where: { id }, data: { workflowRunId: run.runId } });
  } catch (e) {
    console.warn("[video tools] workflow unavailable, running inline:", errorMessage(e));
    void runMediaTool(id);
  }
}

export type { VideoTheme };
