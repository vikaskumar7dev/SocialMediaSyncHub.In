import "server-only";
import type { ClipAspect, ClipFraming, ClipSegment } from "./types";

/**
 * Clip framing + on-screen text.
 *
 *  - Framing: a landscape source cut to 9:16 (or 1:1) either fills the frame with a crop that follows the subject,
 *    or — when important content (slides, screen recordings, text) spreads across the width — is shown whole
 *    ("fit") over a blurred, darkened copy of itself. "auto" decides per clip from the frames' edge map:
 *    a free, fast ffmpeg measurement, no AI call.
 *  - Text: captions, the hook headline (top) and the cliffhanger end card are one ASS file rendered by libass with
 *    complex shaping, so Hindi and other Indic scripts join correctly (ffmpeg's subtitles/drawtext can't shape them).
 */

export type Layout = { mode: "fill" | "fit"; focusX: number };

const GRID_W = 64;
const GRID_H = 36;

/** Output size per aspect. */
export const OUT_SIZE: Record<ClipAspect, { W: number; H: number } | null> = {
  "9:16": { W: 1080, H: 1920 },
  "1:1": { W: 1080, H: 1080 },
  "16:9": { W: 1920, H: 1080 },
  original: null,
};

/**
 * Decides fill vs fit from edge maps (64×36 grayscale) of frames sampled across the clip.
 * `frames` is the raw bytes of N frames back to back. `targetRatio` is width/height of the output.
 */
export function decideLayout(frames: Buffer, srcRatio: number, targetRatio: number, framing: ClipFraming): Layout {
  if (framing === "fit") return { mode: "fit", focusX: 0.5 };
  if (srcRatio <= targetRatio * 1.05) return { mode: "fill", focusX: 0.5 }; // already narrow enough: nothing to lose
  const n = Math.floor(frames.length / (GRID_W * GRID_H));
  const col = new Array<number>(GRID_W).fill(0);
  for (let f = 0; f < n; f++)
    for (let y = 0; y < GRID_H; y++)
      for (let x = 0; x < GRID_W; x++) col[x] += frames[f * GRID_W * GRID_H + y * GRID_W + x];
  const total = col.reduce((a, b) => a + b, 0);
  // Visible strip width (in grid columns) when filling the target frame.
  const strip = Math.max(4, Math.round(GRID_W * (targetRatio / srcRatio)));
  if (!n || total < n * GRID_W * GRID_H * 2) return { mode: "fill", focusX: 0.5 }; // flat/blurry: a centre crop is fine
  // Best strip position = the one holding the most edge mass (follows the speaker / the busy part of the frame).
  let best = 0;
  let bestSum = -1;
  for (let x0 = 0; x0 + strip <= GRID_W; x0++) {
    let s = 0;
    for (let x = x0; x < x0 + strip; x++) s += col[x];
    if (s > bestSum) {
      bestSum = s;
      best = x0;
    }
  }
  const focusX = (best + strip / 2) / GRID_W;
  if (framing === "fill") return { mode: "fill", focusX };
  // Share of the frame's detail that a crop would throw away. Talking heads on plain backgrounds lose little;
  // slides, code and screen recordings lose a lot → show the whole frame instead.
  const lost = 1 - bestSum / total;
  const lostRatioOfArea = 1 - strip / GRID_W;
  return lost > Math.max(0.3, lostRatioOfArea * 0.55) ? { mode: "fit", focusX: 0.5 } : { mode: "fill", focusX };
}

/** Shell snippet: writes N edge-map frames (64×36 gray) of `source.video` between start and end to `edges${i}.raw`. */
export function edgeSampleCmd(index: number, start: number, end: number, samples = 5) {
  const len = Math.max(0.5, end - start);
  const times = Array.from({ length: samples }, (_, k) => +(start + (len * (k + 0.5)) / samples).toFixed(2));
  const parts = times.map(
    (t) =>
      `ffmpeg -hide_banner -loglevel error -ss ${t} -i source.video -frames:v 1 -vf "scale=${GRID_W * 4}:${GRID_H * 4},edgedetect=low=0.08:high=0.25,scale=${GRID_W}:${GRID_H}:flags=area,format=gray" -f rawvideo - >> edges${index}.raw`,
  );
  return `rm -f edges${index}.raw && ${parts.join(" && ")}`;
}

/** ffmpeg filter_complex for the picture: [0:v] → [v]. Text (ASS) is added by the caller. */
export function pictureFilter(aspect: ClipAspect, layout: Layout) {
  const size = OUT_SIZE[aspect];
  if (!size) return "[0:v]scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))',setsar=1[v]";
  const { W, H } = size;
  if (layout.mode === "fit") {
    // Whole frame, full width, a little above centre (room for the headline on top and captions below),
    // over a blurred, darkened fill of the same video.
    const fgY = Math.round(H * 0.5 - (H * 0.5) / 2.6);
    return (
      `[0:v]split=2[bgsrc][fgsrc];` +
      // The blurred fill is made at 1/4 size and scaled up: same look, a fraction of the work.
      `[bgsrc]scale=${W / 4}:${H / 4}:force_original_aspect_ratio=increase,crop=${W / 4}:${H / 4},boxblur=8:2,eq=brightness=-0.18:saturation=1.15,scale=${W}:${H}[bg];` +
      `[fgsrc]scale=${W}:-2:force_original_aspect_ratio=decrease,setsar=1[fg];` +
      `[bg][fg]overlay=(W-w)/2:'min(${fgY},(H-h)/2)',setsar=1[v]`
    );
  }
  // Fill: crop to the target ratio around focusX, then scale.
  const r = (W / H).toFixed(5);
  const fx = Math.max(0, Math.min(1, layout.focusX)).toFixed(3);
  return (
    `[0:v]crop='if(gt(iw/ih,${r}),ih*${r},iw)':'if(gt(iw/ih,${r}),ih,iw/${r})':` +
    `'if(gt(iw/ih,${r}),max(0,min(iw-ih*${r},iw*${fx}-ih*${r}/2)),0)':'if(gt(iw/ih,${r}),0,(ih-iw/${r})/2)',` +
    `scale=${W}:${H},setsar=1[v]`
  );
}

// ─── ASS text ────────────────────────────────────────────────────────────

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  return `${Math.floor(cs / 360000)}:${String(Math.floor((cs % 360000) / 6000)).padStart(2, "0")}:${String(Math.floor((cs % 6000) / 100)).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};

/** Noto font that has the text's script (they also contain Latin), else a bold display font. */
function fontFor(text: string) {
  if (/[ऀ-ॿ]/.test(text)) return "Noto Sans Devanagari";
  if (/[ঀ-৿]/.test(text)) return "Noto Sans Bengali";
  if (/[஀-௿]/.test(text)) return "Noto Sans Tamil";
  if (/[ఀ-౿]/.test(text)) return "Noto Sans Telugu";
  if (/[઀-૿]/.test(text)) return "Noto Sans Gujarati";
  if (/[਀-੿]/.test(text)) return "Noto Sans Gurmukhi";
  if (/[؀-ۿ]/.test(text)) return "Noto Sans Arabic";
  return "Montserrat";
}

/** Emoji and other symbols libass can't colour-render are dropped from on-screen text. */
const clean = (t: string) =>
  t
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[{}\\]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Wraps text into lines of at most `max` characters (by words). */
function wrap(text: string, max: number) {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(" ")) {
    if (cur && (cur + " " + w).length > max) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines.join("\\N");
}

/**
 * The clip's ASS file: captions (short 3–4 word chunks), the hook headline (first seconds, or the whole clip in
 * "fit" mode where the top area is free), and the cliffhanger end card (last ~2.8 s).
 */
export function clipAss(opts: {
  aspect: ClipAspect;
  layout: Layout;
  segs: ClipSegment[];
  start: number;
  end: number;
  captions: boolean;
  headline?: string;
  ending?: string;
  srcW: number;
  srcH: number;
}) {
  const size = OUT_SIZE[opts.aspect] ?? { W: opts.srcW >= opts.srcH ? 1920 : 1080, H: opts.srcW >= opts.srcH ? Math.round((1920 * opts.srcH) / opts.srcW) : 1920 };
  const { W, H } = size;
  const vertical = H > W;
  const len = Math.max(0.5, opts.end - opts.start);
  const fit = opts.layout.mode === "fit" && vertical;
  // Where the picture sits in fit mode (matches pictureFilter).
  const fgH = Math.round((W * opts.srcH) / opts.srcW);
  const fgTop = Math.min(Math.round(H * 0.5 - (H * 0.5) / 2.6), Math.round((H - fgH) / 2));
  const capSize = vertical ? 74 : 56;
  const headSize = vertical ? 76 : 60;
  const events: string[] = [];
  const ev = (a: number, b: number, style: string, text: string, extra = "") =>
    b > a + 0.05 && events.push(`Dialogue: 0,${assTime(a)},${assTime(b)},${style},,0,0,0,,{\\fn${fontFor(text)}${extra}}${text}`);

  // Captions: 3–4 words per cue (4 for Latin, 3 for long Indic words), timed across the sentence.
  if (opts.captions) {
    const capY = fit ? Math.min(H - 220, fgTop + fgH + 150) : Math.round(H * (vertical ? 0.72 : 0.86));
    for (const s of opts.segs) {
      if (s.end <= opts.start || s.start >= opts.end) continue;
      const words = clean(s.text).split(" ").filter(Boolean);
      if (!words.length) continue;
      const per = /[ऀ-෿]/.test(s.text) ? 3 : 4;
      const groups: string[] = [];
      for (let i = 0; i < words.length; i += per) groups.push(words.slice(i, i + per).join(" "));
      const a = Math.max(s.start, opts.start) - opts.start;
      const b = Math.min(s.end, opts.end) - opts.start;
      const step = (b - a) / groups.length;
      groups.forEach((g, i) => ev(a + i * step, a + (i + 1) * step, "Cap", wrap(g, vertical ? 22 : 40), `\\pos(${W / 2},${capY})\\fad(60,0)`));
    }
  }

  // Hook headline: yellow on a dark box at the top.
  const head = clean(opts.headline ?? "");
  if (head) {
    const y = fit ? Math.max(140, Math.round(fgTop / 2) + 20) : Math.round(H * 0.13);
    const until = fit ? len - (opts.ending ? 2.8 : 0) : Math.min(len, 4);
    ev(0, until, "Head", wrap(head, vertical ? 20 : 36), `\\pos(${W / 2},${y})\\fad(200,150)`);
  }

  // Cliffhanger / CTA end card: centred, with a pop-in.
  const end = clean(opts.ending ?? "");
  if (end && len > 6) {
    const a = Math.max(0, len - 2.8);
    ev(a, len, "End", wrap(end, vertical ? 18 : 32), `\\pos(${W / 2},${Math.round(H * 0.45)})\\fad(120,0)\\t(0,180,\\fscx112\\fscy112)\\t(180,320,\\fscx100\\fscy100)`);
  }

  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Montserrat,${capSize},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,1,0,0,0,100,100,0,0,1,6,2,5,60,60,0,1
Style: Head,Montserrat,${headSize},&H0000E1FF,&H0000E1FF,&H1E000000,&H00000000,1,0,0,0,100,100,0,0,3,22,0,5,50,50,0,1
Style: End,Montserrat,${headSize + 6},&H00FFFFFF,&H00FFFFFF,&H1E1D1DE6,&H00000000,1,0,0,0,100,100,0,0,3,26,0,5,50,50,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}
