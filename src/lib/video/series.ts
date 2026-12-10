import "server-only";
import { prisma } from "@/lib/db";
import { apiFetch } from "@/lib/http";
import { generateOnce } from "@/lib/ai";
import { speakToSandbox } from "@/lib/ai-media";
import { getSandbox } from "@/lib/media-sandbox";
import { readMediaAsBlob } from "@/lib/media";
import { errorMessage } from "@/lib/meta/graph";
import { saveGeneratedMedia } from "@/lib/creative/engine";
import { transcriber } from "@/lib/clips/engine";
import type { Prisma } from "@/generated/prisma/client";
import { MUSIC_MOODS, type MusicMood } from "./catalog";
import { cleanText, musicGraph, timeWords, type TimedWord } from "./fx";
import { sh } from "./engine";

/**
 * Story series from one long recording (e.g. a 30-minute story):
 *   transcribe (Whisper, word timings) → AI splits it into parts at cliffhanger moments, each with a title,
 *   script, subtitles and an end hook → the user reviews/overrides → each part renders as its own video with
 *   the real recording as the voiceover. The recording can also be edited with a plain-language prompt.
 * Stored as a CreativeJob of type "series"; parts are rendered as normal "video" jobs.
 */

export type SeriesInput = {
  audioMediaId: string;
  language: string;
  /** Target length of each part in seconds. */
  partSeconds: number;
  hookStyle: "cliffhanger" | "question" | "teaser";
  scriptModel?: string;
  /** Series name shown on end cards ("Part 3 coming soon"). */
  name: string;
};
export type Sentence = { start: number; end: number; text: string };
export type SeriesPart = {
  title: string;
  summary: string;
  /** Sentence range in the transcript (inclusive). */
  first: number;
  last: number;
  start: number;
  end: number;
  /** Story script (defaults to the transcript of the part; the user can override it). */
  script: string;
  /** Subtitle override: one line per sentence. Empty = the transcript. */
  subtitles?: string;
  /** Cliffhanger line for the end card. */
  hook: string;
  /** Video job made from this part. */
  jobId?: string;
};
export type AudioOp =
  | { op: "cut"; start: number; end: number }
  | { op: "keep"; start: number; end: number }
  | { op: "insert_tts"; at: number; text: string }
  | { op: "replace_tts"; start: number; end: number; text: string }
  | { op: "speed"; factor: number }
  | { op: "volume"; db: number }
  | { op: "denoise" }
  | { op: "normalize" }
  | { op: "trim_silence" }
  | { op: "fade"; in?: number; out?: number }
  | { op: "music"; mood: MusicMood; volume: number };
export type SeriesEdit = { prompt: string; ops: AudioOp[]; at: string; fromMediaId: string; mediaId?: string; summary?: string; error?: string };
export type SeriesOutput = {
  /** The recording in use (changes after an audio edit). */
  audioMediaId?: string;
  duration?: number;
  words?: TimedWord[];
  sentences?: Sentence[];
  parts?: SeriesPart[];
  edits?: SeriesEdit[];
  /** Prompt waiting to be applied to the recording. */
  pendingEdit?: string;
  notes?: string[];
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const dirOf = (id: string) => `/vercel/sandbox/series/${id}`;
const CHUNK = 600;
const lastErr = (e: string) =>
  e
    .split("\n")
    .filter((l) => l.trim())
    .slice(-2)
    .join(" ")
    .slice(0, 300);
export const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

async function job(id: string) {
  return prisma.creativeJob.findUniqueOrThrow({ where: { id } });
}
async function patch(
  id: string,
  data: { status?: string; progress?: number; message?: string; error?: string | null; finishedAt?: Date },
  out?: Partial<SeriesOutput>,
) {
  let output: SeriesOutput | undefined;
  if (out) output = { ...(((await job(id)).output as SeriesOutput | null) ?? {}), ...out };
  await prisma.creativeJob.update({ where: { id }, data: { ...data, ...(output ? { output: output as unknown as Prisma.InputJsonValue } : {}) } });
}
async function fail(id: string, error: string) {
  await patch(id, { status: "FAILED", error: error.slice(0, 1000), message: "Failed", finishedAt: new Date() });
  await sh(`rm -rf ${q(dirOf(id))}`).catch(() => undefined);
}

/** Parses an AI's JSON even with code fences, trailing commas, unquoted keys or curly quotes. */
export function looseJson<T>(text: string): T | null {
  const m = text.replace(/```(?:json)?/gi, "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  const tries = [
    m[0],
    m[0]
      .replace(/[“”]/g, '"')
      .replace(/,\s*([}\]])/g, "$1")
      .replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":'),
  ];
  for (const t of tries) {
    try {
      return JSON.parse(t) as T;
    } catch {
      // next repair
    }
  }
  return null;
}

const WHISPER_LANG: Record<string, string> = {
  Hindi: "hi",
  Marathi: "mr",
  Bengali: "bn",
  Tamil: "ta",
  Telugu: "te",
  Arabic: "ar",
  Spanish: "es",
  Portuguese: "pt",
  French: "fr",
  German: "de",
  Indonesian: "id",
  English: "en",
};

// ─── 1. Transcribe ────────────────────────────────────────────────────────

async function transcribeSeries(id: string) {
  const j = await job(id);
  const i = j.input as SeriesInput;
  const out = (j.output as SeriesOutput | null) ?? {};
  const mediaId = out.audioMediaId ?? i.audioMediaId;
  if (out.sentences?.length) return; // already transcribed (re-split with new settings)
  const t = await transcriber(j.userId);
  if (!t) throw new Error("Transcribing the story needs a Groq or OpenAI key (AI → Models & keys). Groq has a free tier.");
  const media = await prisma.media.findFirst({ where: { id: mediaId, userId: j.userId } });
  if (!media) throw new Error("The story audio was deleted.");
  await patch(id, { status: "TRANSCRIBING", progress: 5, message: "Preparing the audio…", error: null });
  const dir = dirOf(id);
  const sbx = await getSandbox();
  await sh(`rm -rf ${q(dir)} && mkdir -p ${q(dir)}`);
  await sbx.writeFiles([{ path: `${dir}/src.${media.ext}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
  // 16 kHz mono at 32 kbps: a 10-minute chunk is ~2.4 MB, well under Whisper's upload limit.
  const r = await sh(
    `cd ${q(dir)} && ffprobe -v error -show_entries format=duration -of csv=p=0 src.${media.ext} && ffmpeg -hide_banner -loglevel error -y -i src.${media.ext} -vn -ac 1 -ar 16000 -b:a 32k -f segment -segment_time ${CHUNK} chunk_%03d.mp3 && ls chunk_*.mp3`,
    280_000,
  );
  if (r.code !== 0) throw new Error(`Couldn't read the audio: ${lastErr(r.err)}`);
  const lines = r.out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const duration = Number(lines[0]) || 0;
  const chunks = lines.filter((l) => l.endsWith(".mp3")).sort();
  if (!chunks.length || duration < 20) throw new Error("The audio is too short (or has no sound). Use a recording of at least a minute.");
  if (duration > 3 * 3600) throw new Error("The audio is longer than 3 hours. Split it first.");

  const words: TimedWord[] = [];
  const sentences: Sentence[] = [];
  for (let c = 0; c < chunks.length; c++) {
    await patch(id, {
      progress: 8 + Math.round((c / chunks.length) * 50),
      message: `Transcribing ${mmss(c * CHUNK)}–${mmss(Math.min(duration, (c + 1) * CHUNK))} of ${mmss(duration)}…`,
    });
    const audio = await sbx.readFileToBuffer({ path: `${dir}/${chunks[c]}` });
    if (!audio) throw new Error("Audio chunk missing.");
    const off = c * CHUNK;
    let body: {
      words?: { word: string; start: number; end: number }[];
      segments?: { text: string; start: number; end: number; no_speech_prob?: number }[];
      error?: { message?: string };
    } = {};
    let ok = false;
    let err = "";
    for (const model of t.models) {
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }), chunks[c]);
      form.set("model", model);
      form.set("response_format", "verbose_json");
      if (WHISPER_LANG[i.language]) form.set("language", WHISPER_LANG[i.language]);
      form.append("timestamp_granularities[]", "word");
      form.append("timestamp_granularities[]", "segment");
      const res = await apiFetch("Transcription", t.url, { method: "POST", headers: { Authorization: `Bearer ${t.apiKey}` }, body: form }, "upload");
      body = (await res.json().catch(() => ({}))) as typeof body;
      if (res.ok) {
        ok = true;
        break;
      }
      err = res.status === 401 ? "the API key was rejected" : (body.error?.message ?? `HTTP ${res.status}`);
      if (res.status !== 404 && !/model/i.test(err)) break;
    }
    if (!ok) throw new Error(`Transcription with ${t.name} failed: ${err.slice(0, 200)}`);
    const segs = (body.segments ?? []).filter((s) => s.text.trim() && !((s.no_speech_prob ?? 0) > 0.7));
    for (const s of segs) sentences.push({ start: +(s.start + off).toFixed(2), end: +(s.end + off).toFixed(2), text: cleanText(s.text) });
    if (body.words?.length) for (const w of body.words) words.push({ text: w.word.trim(), start: +(w.start + off).toFixed(2), end: +(w.end + off).toFixed(2) });
    else for (const s of segs) words.push(...timeWords(s.text, s.start + off, s.end + off));
  }
  // Merge tiny Whisper segments so a "sentence" is at least ~2.5 s (cleaner scene and part cuts).
  const merged: Sentence[] = [];
  for (const s of sentences) {
    const prev = merged[merged.length - 1];
    if (prev && (prev.end - prev.start < 2.5 || s.end - s.start < 1) && !/[.!?।]$/.test(prev.text)) {
      prev.text = `${prev.text} ${s.text}`;
      prev.end = s.end;
    } else merged.push({ ...s });
  }
  if (merged.length < 2) throw new Error("No speech was found in the audio.");
  await patch(
    id,
    { progress: 60, message: `Transcribed ${merged.length} sentences (${mmss(duration)})` },
    { audioMediaId: mediaId, duration, words: words.filter((w) => w.text), sentences: merged, parts: [] },
  );
}

// ─── 2. Split into parts with hooks ───────────────────────────────────────

const HOOKS: Record<SeriesInput["hookStyle"], string> = {
  cliffhanger: "a cliffhanger: stop right before a reveal and tease it in one tense line",
  question: "a question that makes viewers guess what happens next",
  teaser: "a short teaser of the next part's most exciting moment, without spoiling it",
};

/** Even split at sentence boundaries: the fallback when the AI's plan is unusable. */
function evenParts(sentences: Sentence[], partSeconds: number) {
  const total = sentences[sentences.length - 1].end;
  const n = Math.max(1, Math.round(total / partSeconds));
  const parts: { first: number; last: number }[] = [];
  let first = 0;
  for (let k = 0; k < sentences.length; k++) {
    const target = (total * (parts.length + 1)) / n;
    if ((sentences[k].end >= target && parts.length < n - 1) || k === sentences.length - 1) {
      parts.push({ first, last: k });
      first = k + 1;
    }
  }
  return parts;
}

type PlanPart = { first: number; last: number; title?: string; summary?: string; hook?: string; fresh?: boolean };

/** Allowed part length around the target: 70%–130%. */
export const PART_MIN = 0.7;
export const PART_MAX = 1.3;

/**
 * Picks the final cut points over the whole story at once (dynamic programming over sentence
 * boundaries): every part stays near the target length (70%–130% when the sentences allow it), and
 * the AI's cliffhanger cuts are kept wherever they fit. Parts ending on a new cut come back marked
 * `fresh` (they need a hook written); a part keeps the AI's title only if it starts and ends where
 * the AI's part did.
 */
export function balanceParts(plan: PlanPart[], sentences: Sentence[], target: number, total: number): PlanPart[] {
  const S = sentences.length;
  if (!S) return plan;
  const from = (k: number) => (k === 0 ? 0 : sentences[k].start);
  const to = (k: number) => (k >= S - 1 ? total : sentences[k + 1].start);
  const min = target * PART_MIN;
  const max = target * PART_MAX;
  const byLast = new Map(plan.map((p) => [p.last, p]));
  const cost = (a: number, b: number) => {
    const L = to(b) - from(a);
    const dev = (L - target) / target;
    let c = dev * dev * 10;
    if (L < min) c += 50 + ((min - L) / target) * 100;
    if (L > max) c += 50 + ((L - max) / target) * 100;
    if (b < S - 1 && !byLast.has(b)) c += 1.5; // moving off an AI cliffhanger cut: only worth it to fix a bad length
    return c;
  };
  // best[b + 1] = cheapest way to cut sentences 0..b into parts; parts never span more than 4× the target.
  const best = new Array<number>(S + 1).fill(Infinity);
  const prev = new Array<number>(S + 1).fill(-1);
  best[0] = 0;
  for (let b = 0; b < S; b++) {
    for (let a = b; a >= 0; a--) {
      if (to(b) - from(a) > target * 4 && a < b) break;
      const c = best[a] + cost(a, b);
      if (c < best[b + 1]) {
        best[b + 1] = c;
        prev[b + 1] = a;
      }
    }
  }
  const out: PlanPart[] = [];
  for (let end = S; end > 0; end = prev[end]) {
    const first = prev[end];
    const last = end - 1;
    const ai = byLast.get(last) ?? (last === S - 1 ? plan[plan.length - 1] : undefined);
    const same = ai && ai.first === first;
    out.unshift({ first, last, hook: ai?.hook, title: same ? ai.title : undefined, summary: same ? ai.summary : undefined, fresh: !ai });
  }
  return out;
}

async function splitSeries(id: string) {
  const j = await job(id);
  const i = j.input as SeriesInput;
  const out = (j.output as SeriesOutput) ?? {};
  const sentences = out.sentences ?? [];
  const total = out.duration ?? sentences[sentences.length - 1]?.end ?? 0;
  const n = Math.max(1, Math.min(60, Math.round(total / i.partSeconds)));
  await patch(id, { status: "SPLITTING", progress: 65, message: `Finding ${n} cliffhanger cut points…` });
  const listing = sentences.map((s, k) => `[${k}] (${mmss(s.start)}) ${s.text}`).join("\n");
  let plan: PlanPart[] = [];
  const ends = Array.from({ length: n - 1 }, (_, k) => mmss(((k + 1) * total) / n)).join(", ");
  const ask = (extra = "") =>
    generateOnce({
      userId: j.userId,
      tag: "story-series",
      modelRef: i.scriptModel,
      maxOutputTokens: Math.min(16_000, 2000 + n * 260),
      system:
        "You are a story editor for short-form video series. You cut a long narrated story into episodes so each ends on a moment that makes viewers wait for the next one. Reply with JSON only, no markdown.",
      prompt: `This is a transcript of a ${mmss(total)} narrated story, one numbered sentence per line with its start time.
Cut it into about ${n} parts of roughly ${Math.round(i.partSeconds)} seconds each (each part must stay between ${Math.round(i.partSeconds * PART_MIN)} and ${Math.round(i.partSeconds * PART_MAX)} seconds; aim to end parts near ${ends || "the end"}, moving each cut a little to land on a strong moment). Every sentence belongs to exactly one part, in order, no gaps or overlaps.
End each part (except the last) on a suspenseful beat. For each part write in ${i.language}${/^(Hindi|Marathi)$/.test(i.language) ? " (Devanagari script)" : ""}:
- "title": short episode title (max 8 words)
- "summary": one sentence about what happens (for the AI that draws the pictures; this one in English)
- "hook": the end-card line, ${HOOKS[i.hookStyle]} (max 15 words; for the last part, a closing line)
Return {"parts":[{"first":0,"last":12,"title":"…","summary":"…","hook":"…"},…]}

Transcript:
${listing.slice(0, 120_000)}${extra}`,
    });
  try {
    let answer = await ask();
    let parsed = looseJson<{ parts?: typeof plan }>(answer);
    if (!parsed?.parts?.length) {
      // One more try, asking for strict JSON (free models sometimes slip).
      answer = await ask("\n\nIMPORTANT: your previous answer was not valid JSON. Reply with ONE valid JSON object, double-quoted keys, no comments.");
      parsed = looseJson<{ parts?: typeof plan }>(answer);
    }
    plan = (parsed?.parts ?? []).filter((p) => Number.isInteger(p.first) && Number.isInteger(p.last));
  } catch (e) {
    await patch(id, {}, { notes: [...(out.notes ?? []), `AI split failed (${errorMessage(e).slice(0, 160)}); used an even split.`] });
  }
  // Repair: sort, clamp, close gaps, drop overlaps; fall back to an even split if nothing usable came back.
  plan.sort((a, b) => a.first - b.first);
  const fixed: typeof plan = [];
  let next = 0;
  for (const p of plan) {
    const last = Math.min(sentences.length - 1, p.last);
    if (last < next) continue;
    fixed.push({ ...p, first: next, last });
    next = last + 1;
  }
  if (fixed.length && next < sentences.length) fixed[fixed.length - 1].last = sentences.length - 1;
  const before = fixed.length;
  const use = balanceParts(fixed.length ? fixed : evenParts(sentences, i.partSeconds), sentences, i.partSeconds, total);
  const fresh = use.map((p, k) => ({ p, k })).filter(({ p }) => p.fresh || !p.hook || !p.title);
  if (fixed.length && (use.length !== before || fresh.some(({ p }) => p.fresh))) {
    const notes = ((await job(id)).output as SeriesOutput)?.notes ?? [];
    await patch(id, {}, { notes: [...notes, `Balanced part lengths to about ${Math.round(i.partSeconds)} s each (${before} → ${use.length} parts).`] });
  }
  if (fresh.length) {
    // Write titles and hooks for cut points the balancing (or the even split) created.
    await patch(id, { progress: 85, message: `Writing hooks for ${fresh.length} part${fresh.length === 1 ? "" : "s"}…` });
    try {
      const listing2 = fresh
        .map(({ p, k }) => `Part index ${k}${k === use.length - 1 ? " (LAST part)" : ""}:\n${sentences.slice(p.first, p.last + 1).map((s) => s.text).join(" ").slice(0, 4000)}`)
        .join("\n\n");
      const answer = await generateOnce({
        userId: j.userId,
        tag: "story-series",
        modelRef: i.scriptModel,
        maxOutputTokens: Math.min(8000, 600 + fresh.length * 260),
        system: "You are a story editor for short-form video series. Reply with JSON only, no markdown.",
        prompt: `These are episodes of a narrated story. For each, write in ${i.language}${/^(Hindi|Marathi)$/.test(i.language) ? " (Devanagari script)" : ""}:
- "title": short episode title (max 8 words)
- "summary": one sentence about what happens (in English)
- "hook": the end-card line, ${HOOKS[i.hookStyle]} (max 15 words; for the LAST part, a closing line)
Return {"parts":[{"index":0,"title":"…","summary":"…","hook":"…"},…]}

${listing2}`,
      });
      const got = looseJson<{ parts?: { index: number; title?: string; summary?: string; hook?: string }[] }>(answer)?.parts ?? [];
      for (const g of got) {
        const p = use[g.index];
        if (!p || !fresh.some((f) => f.k === g.index)) continue;
        if (g.title && (p.fresh || !p.title)) p.title = g.title;
        if (g.summary && (p.fresh || !p.summary)) p.summary = g.summary;
        if (g.hook && (p.fresh || !p.hook)) p.hook = g.hook;
      }
    } catch {
      // Titles fall back to "Part N" and the summary to the part's text; hooks can be written by hand.
    }
  }
  const parts: SeriesPart[] = use.map((p, k) => {
    const ss = sentences.slice(p.first, p.last + 1);
    return {
      title: cleanText(String(p.title ?? "")).slice(0, 120) || `Part ${k + 1}`,
      summary:
        cleanText(String(p.summary ?? "")).slice(0, 400) ||
        ss
          .map((s) => s.text)
          .join(" ")
          .slice(0, 300),
      first: p.first,
      last: p.last,
      start: k === 0 ? 0 : ss[0].start,
      end: k === use.length - 1 ? total : (sentences[p.last + 1]?.start ?? ss[ss.length - 1].end),
      script: ss.map((s) => s.text).join(" "),
      hook: cleanText(String(p.hook ?? "")).slice(0, 200),
    };
  });
  await patch(id, { status: "DONE", progress: 100, message: `${parts.length} parts ready to review`, finishedAt: new Date() }, { parts });
}

/** Transcribe + split (also re-run after an audio edit). */
export async function runSeries(id: string) {
  try {
    const j = await job(id);
    if (j.status === "FAILED") return;
    await transcribeSeries(id);
    await splitSeries(id);
    await sh(`rm -rf ${q(dirOf(id))}`).catch(() => undefined);
  } catch (e) {
    await fail(id, errorMessage(e));
  }
}

// ─── 3. Edit the recording with a prompt ──────────────────────────────────

const clampNum = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Turns a plain-language request into audio edit operations (validated; unknown ops are dropped). */
async function planEdit(userId: string, prompt: string, out: SeriesOutput, language: string, modelRef?: string): Promise<{ ops: AudioOp[]; summary: string }> {
  const total = out.duration ?? 0;
  const listing = (out.sentences ?? []).map((s) => `(${s.start.toFixed(1)}–${s.end.toFixed(1)}) ${s.text}`).join("\n");
  const answer = await generateOnce({
    userId,
    tag: "story-audio-edit",
    modelRef,
    maxOutputTokens: 3000,
    system: "You turn audio editing requests into a JSON list of operations for a narrated story recording. Reply with JSON only.",
    prompt: `The recording is ${total.toFixed(1)} seconds. Transcript with times in seconds:
${listing.slice(0, 100_000)}

Request: """${prompt.slice(0, 1500)}"""

Allowed operations (times in seconds of the ORIGINAL recording):
{"op":"cut","start":s,"end":s}            remove a range
{"op":"keep","start":s,"end":s}           keep only this range
{"op":"insert_tts","at":s,"text":"…"}    insert a newly spoken line (in ${language}) at a time
{"op":"replace_tts","start":s,"end":s,"text":"…"}  replace a range with a newly spoken line
{"op":"speed","factor":0.5-2}
{"op":"volume","db":-20-20}
{"op":"denoise"}  {"op":"normalize"}  {"op":"trim_silence"}
{"op":"fade","in":seconds,"out":seconds}
{"op":"music","mood":"${MUSIC_MOODS.filter((m) => m.id !== "none")
      .map((m) => m.id)
      .join("|")}","volume":5-60}
Use sentence times from the transcript to find the parts the request is about. Return {"summary":"what you will do, one sentence","ops":[…]}`,
  });
  const raw = looseJson<{ summary?: string; ops?: Record<string, unknown>[] }>(answer) ?? {};
  const ops: AudioOp[] = [];
  const t = (v: unknown) => clampNum(v, 0, total, NaN);
  for (const o of raw.ops ?? []) {
    switch (o.op) {
      case "cut":
      case "keep": {
        const s = t(o.start);
        const e = t(o.end);
        if (e > s) ops.push({ op: o.op, start: s, end: e });
        break;
      }
      case "insert_tts":
        if (typeof o.text === "string" && o.text.trim() && Number.isFinite(t(o.at)))
          ops.push({ op: "insert_tts", at: t(o.at), text: o.text.trim().slice(0, 600) });
        break;
      case "replace_tts": {
        const s = t(o.start);
        const e = t(o.end);
        if (e > s && typeof o.text === "string" && o.text.trim()) ops.push({ op: "replace_tts", start: s, end: e, text: o.text.trim().slice(0, 600) });
        break;
      }
      case "speed":
        ops.push({ op: "speed", factor: clampNum(o.factor, 0.5, 2, 1) });
        break;
      case "volume":
        ops.push({ op: "volume", db: clampNum(o.db, -20, 20, 0) });
        break;
      case "denoise":
      case "normalize":
      case "trim_silence":
        ops.push({ op: o.op });
        break;
      case "fade":
        ops.push({ op: "fade", in: clampNum(o.in, 0, 10, 0), out: clampNum(o.out, 0, 10, 0) });
        break;
      case "music":
        if (MUSIC_MOODS.some((x) => x.id === o.mood && x.id !== "none"))
          ops.push({ op: "music", mood: o.mood as MusicMood, volume: clampNum(o.volume, 5, 60, 20) });
        break;
    }
  }
  if (!ops.length)
    throw new Error('The AI couldn\'t turn that request into an audio edit. Try being specific, e.g. "remove 2:10–2:25" or "add soft suspense music".');
  return { ops, summary: cleanText(String(raw.summary ?? "")).slice(0, 300) };
}

/** Applies the pending prompt to the recording, saves the result as a new audio file and re-splits the story. */
export async function runSeriesEdit(id: string) {
  const j = await job(id);
  const i = j.input as SeriesInput;
  const out = (j.output as SeriesOutput) ?? {};
  const prompt = out.pendingEdit?.trim();
  if (!prompt) return;
  const fromMediaId = out.audioMediaId ?? i.audioMediaId;
  const edit: SeriesEdit = { prompt, ops: [], at: new Date().toISOString(), fromMediaId };
  try {
    await patch(id, { status: "EDITING", progress: 5, message: "Understanding the edit…", error: null });
    const { ops, summary } = await planEdit(j.userId, prompt, out, i.language, i.scriptModel);
    edit.ops = ops;
    edit.summary = summary;
    await patch(id, { progress: 20, message: summary || "Editing the audio…" });
    const media = await prisma.media.findFirst({ where: { id: fromMediaId, userId: j.userId } });
    if (!media) throw new Error("The story audio was deleted.");
    const dir = `${dirOf(id)}/edit`;
    const sbx = await getSandbox();
    await sh(`rm -rf ${q(dir)} && mkdir -p ${q(dir)}`);
    await sbx.writeFiles([{ path: `${dir}/src.${media.ext}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
    const conv = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i src.${media.ext} -vn -ac 2 -ar 44100 a.wav && ffprobe -v error -show_entries format=duration -of csv=p=0 a.wav`,
      280_000,
    );
    if (conv.code !== 0) throw new Error(`Couldn't read the audio: ${lastErr(conv.err)}`);
    const total = Number(conv.out.trim()) || out.duration || 0;

    // Timeline: original ranges minus cuts (and outside "keep"), with spoken inserts at their times.
    type Piece = { kind: "orig"; s: number; e: number } | { kind: "tts"; file: string };
    const keep = ops.find((o) => o.op === "keep") as Extract<AudioOp, { op: "keep" }> | undefined;
    const removes: [number, number][] = ops.flatMap((o) => (o.op === "cut" || o.op === "replace_tts" ? [[o.start, o.end] as [number, number]] : []));
    if (keep) removes.push([0, keep.start], [keep.end, total]);
    const inserts: { at: number; text: string }[] = ops.flatMap((o) =>
      o.op === "insert_tts" ? [{ at: o.at, text: o.text }] : o.op === "replace_tts" ? [{ at: o.start, text: o.text }] : [],
    );
    const marks = [...new Set([0, total, ...removes.flat(), ...inserts.map((x) => x.at)])].filter((x) => x >= 0 && x <= total).sort((a, b) => a - b);
    const pieces: Piece[] = [];
    let tts = 0;
    for (let k = 0; k < marks.length; k++) {
      for (const ins of inserts.filter((x) => Math.abs(x.at - marks[k]) < 0.001)) {
        const file = `tts${tts++}.mp3`;
        const ok = await speakToSandbox(j.userId, ins.text, `${dir}/${file}`).catch(() => false);
        if (!ok) await speakToSandbox(j.userId, ins.text, `${dir}/${file}`, "espeak");
        pieces.push({ kind: "tts", file });
      }
      if (k === marks.length - 1) break;
      const s = marks[k];
      const e = marks[k + 1];
      const mid = (s + e) / 2;
      if (e - s > 0.02 && !removes.some(([a, b]) => mid > a && mid < b)) pieces.push({ kind: "orig", s, e });
    }
    if (!pieces.length) throw new Error("That edit would remove the whole recording.");

    const inputs = ["-i a.wav", ...pieces.flatMap((p) => (p.kind === "tts" ? [`-i ${p.file}`] : []))];
    const g: string[] = [];
    let ti = 1;
    const labels = pieces.map((p, k) => {
      if (p.kind === "orig")
        g.push(
          `[0:a]atrim=${p.s.toFixed(3)}:${p.e.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=${Math.max(0, p.e - p.s - 0.03).toFixed(3)}:d=0.03[p${k}]`,
        );
      else g.push(`[${ti++}:a]aformat=sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[p${k}]`);
      return `[p${k}]`;
    });
    g.push(`${labels.join("")}concat=n=${labels.length}:v=0:a=1[cat]`);
    const chain: string[] = [];
    for (const o of ops) {
      if (o.op === "denoise") chain.push("highpass=f=70", "afftdn=nf=-25");
      if (o.op === "trim_silence") chain.push("silenceremove=stop_periods=-1:stop_duration=0.7:stop_threshold=-40dB");
      if (o.op === "speed") chain.push(`atempo=${o.factor.toFixed(3)}`);
      if (o.op === "volume") chain.push(`volume=${o.db}dB`);
    }
    const fade = ops.find((o) => o.op === "fade") as Extract<AudioOp, { op: "fade" }> | undefined;
    if (fade?.in) chain.push(`afade=t=in:d=${fade.in}`);
    g.push(`[cat]${chain.length ? chain.join(",") : "anull"}[voice]`);
    const music = ops.find((o) => o.op === "music") as Extract<AudioOp, { op: "music" }> | undefined;
    let final = "[voice]";
    if (music) {
      // Generated music, ducked under the narration.
      await sbx.writeFiles([{ path: `${dir}/music.txt`, content: Buffer.from(musicGraph(music.mood as Exclude<MusicMood, "none">, total + 30)) }]);
      const mr = await sh(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -/filter_complex music.txt -map '[m]' -c:a pcm_s16le music.wav`, 280_000);
      if (mr.code === 0) {
        inputs.push("-i music.wav");
        g.push(
          `[voice]asplit=2[v1][vsc]`,
          `[${ti}:a]volume=${((music.volume / 100) * 1.6).toFixed(2)}[mus]`,
          `[mus][vsc]sidechaincompress=threshold=0.03:ratio=9:attack=20:release=400[duck]`,
          `[v1][duck]amix=inputs=2:normalize=0:duration=first[mixed]`,
        );
        final = "[mixed]";
      }
    }
    const tail: string[] = [];
    if (ops.some((o) => o.op === "normalize") || music || inserts.length) tail.push("loudnorm=I=-16:TP=-1.5:LRA=11");
    g.push(`${final}${tail.length ? tail.join(",") : "anull"},aresample=44100[aout]`);
    await sbx.writeFiles([{ path: `${dir}/edit.txt`, content: Buffer.from(g.join(";\n")) }]);
    await patch(id, { progress: 55, message: "Rendering the edited audio…" });
    const r = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y ${inputs.join(" ")} -/filter_complex edit.txt -map '[aout]' -c:a libmp3lame -b:a 160k out.mp3`,
      290_000,
    );
    if (r.code !== 0) throw new Error(`Audio edit failed: ${lastErr(r.err)}`);
    const fadeOut = fade?.out;
    if (fadeOut) {
      const len = Number((await sh(`ffprobe -v error -show_entries format=duration -of csv=p=0 ${q(`${dir}/out.mp3`)}`)).out.trim()) || 0;
      const d =
        len > fadeOut
          ? await sh(
              `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i out.mp3 -af afade=t=out:st=${(len - fadeOut).toFixed(2)}:d=${fadeOut} -c:a libmp3lame -b:a 160k out2.mp3 && mv out2.mp3 out.mp3`,
              200_000,
            )
          : null;
      if (!d || d.code !== 0) await patch(id, {}, { notes: [...(out.notes ?? []), "Fade-out skipped."] });
    }
    const data = await sbx.readFileToBuffer({ path: `${dir}/out.mp3` });
    if (!data?.length) throw new Error("The edited audio came out empty.");
    const saved = await saveGeneratedMedia(j.userId, data, `${i.name || "story"} (edited).mp3`);
    edit.mediaId = saved.id;
    await patch(
      id,
      { progress: 70, message: "Re-transcribing the edited story…" },
      { audioMediaId: saved.id, pendingEdit: undefined, sentences: undefined, words: undefined, parts: [], edits: [...(out.edits ?? []), edit] },
    );
    await runSeries(id);
  } catch (e) {
    edit.error = errorMessage(e).slice(0, 300);
    await patch(
      id,
      { status: "DONE", progress: 100, message: "Audio edit failed", error: edit.error, finishedAt: new Date() },
      { pendingEdit: undefined, edits: [...(out.edits ?? []), edit] },
    );
  }
}

/** Subtitle words for a part: the transcript's timings, or the user's override lines spread over each sentence. */
export function partWords(out: SeriesOutput, p: SeriesPart): TimedWord[] {
  const sentences = (out.sentences ?? []).slice(p.first, p.last + 1);
  const rel = (w: TimedWord) => ({ text: w.text, start: +(w.start - p.start).toFixed(2), end: +(w.end - p.start).toFixed(2) });
  const lines = p.subtitles?.split("\n").map((l) => l.trim()) ?? [];
  if (lines.some(Boolean)) {
    // One override line per sentence; extra lines share the last sentence's time.
    const out2: TimedWord[] = [];
    sentences.forEach((s, k) => {
      const text = k === sentences.length - 1 ? lines.slice(k).join(" ") : (lines[k] ?? "");
      if (text) out2.push(...timeWords(text, s.start - p.start, s.end - p.start));
    });
    return out2;
  }
  return (out.words ?? []).filter((w) => w.start >= p.start - 0.05 && w.end <= p.end + 0.05).map(rel);
}

export function partSentences(out: SeriesOutput, p: SeriesPart) {
  const lines = p.subtitles?.split("\n").map((l) => l.trim()) ?? [];
  const over = lines.some(Boolean);
  return (out.sentences ?? []).slice(p.first, p.last + 1).map((s, k, all) => ({
    text: (over ? (k === all.length - 1 ? lines.slice(k).join(" ") : lines[k]) : s.text) || s.text,
    start: k === 0 ? 0 : +(s.start - p.start).toFixed(2),
    end: +(s.end - p.start).toFixed(2),
  }));
}

/** Starts the durable workflow, or runs inline when Workflow isn't available. */
export async function startSeries(id: string, mode: "split" | "edit") {
  try {
    const [{ start }, { storySeriesWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/create-video")]);
    const run = await start(storySeriesWorkflow, [id, mode]);
    await prisma.creativeJob.update({ where: { id }, data: { workflowRunId: run.runId } });
  } catch (e) {
    console.warn("[series] workflow unavailable, running inline:", errorMessage(e));
    void (mode === "edit" ? runSeriesEdit(id) : runSeries(id));
  }
}
