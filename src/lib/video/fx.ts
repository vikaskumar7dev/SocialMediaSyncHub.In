// Pure builders for ffmpeg filter graphs, ASS captions and generated music (no I/O; used by the video engine).
// Filter graphs are written to files and passed with `-/filter_complex`, so only filtergraph quoting applies here:
// values containing commas are wrapped in '…'; values never contain ':' or quotes (font files are resolved to paths).

import type { CaptionPos, CaptionStyle, Grade, Motion, MusicMood, SceneLayout, TextAnim, Transition, VideoTheme } from "./catalog";
import { MIXED_TRANSITIONS, fontFamily } from "./catalog";

export const FPS = 30;

/** "#RRGGBB" → "0xRRGGBB" (ffmpeg colour); anything invalid → white. */
export const fcolor = (hex: string, alpha?: number) => {
  const h = /^#?[0-9a-f]{6}$/i.test(hex) ? hex.replace("#", "") : "FFFFFF";
  return `0x${h.toUpperCase()}${alpha !== undefined ? `@${alpha}` : ""}`;
};
/** "#RRGGBB" → ASS "&HAABBGGRR". */
export const acolor = (hex: string, alpha = 0) => {
  const h = /^#?[0-9a-f]{6}$/i.test(hex) ? hex.replace("#", "") : "FFFFFF";
  const a = Math.max(0, Math.min(255, Math.round(alpha * 255)))
    .toString(16)
    .padStart(2, "0");
  return `&H${a}${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`.toUpperCase();
};

/** Removes emoji and control characters (fonts in the sandbox can't draw colour emoji). */
export const cleanText = (s: string) =>
  s
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}]/gu, "")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Wraps text to lines that fit `width` px at `size` px (approximate glyph widths per font). */
export function wrap(text: string, width: number, size: number, font: string, maxLines = 4): string[] {
  const factor = /Bebas/.test(font) ? 0.42 : /Serif/.test(font) ? 0.6 : /Devanagari/.test(font) ? 0.62 : 0.57;
  const perLine = Math.max(8, Math.floor(width / (size * factor)));
  const words = cleanText(text).split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + " " + w).length <= perLine) cur += " " + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[.,;:!?]*$/, "")}…`;
    return kept;
  }
  return lines;
}

// ─── Picture: motion, grade, effects ──────────────────────────────────────

const AUTO_MOTIONS: Motion[] = ["zoom-in", "pan-right", "zoom-out", "pan-left", "pan-up"];
export const sceneMotion = (m: Motion, i: number): Motion => (m === "auto" ? AUTO_MOTIONS[i % AUTO_MOTIONS.length] : m);

/**
 * Camera motion on a still image or a video: the input is scaled to cover a 1.25× canvas, then zoompan moves a
 * W×H window over it. For stills `d` is the whole scene (one input frame → N output frames); for video d=1.
 */
export function motionFilter(m: Motion, W: number, H: number, frames: number, still: boolean) {
  const N = Math.max(1, frames);
  const p = `min(on/${N},1)`;
  const ease = `(0.5-0.5*cos(PI*${p}))`;
  let z = "1.0";
  let x = "iw/2-(iw/zoom/2)";
  let y = "ih/2-(ih/zoom/2)";
  switch (m) {
    case "zoom-in":
      z = `1+0.14*${ease}`;
      break;
    case "zoom-out":
      z = `1.14-0.14*${ease}`;
      break;
    case "pan-left":
      z = "1.15";
      x = `(iw-iw/zoom)*(1-${ease})`;
      break;
    case "pan-right":
      z = "1.15";
      x = `(iw-iw/zoom)*${ease}`;
      break;
    case "pan-up":
      z = "1.15";
      y = `(ih-ih/zoom)*(1-${ease})`;
      break;
    case "shake":
      z = "1.08";
      x = "(iw-iw/zoom)/2+10*sin(on*0.7)+5*sin(on*1.9)";
      y = "(ih-ih/zoom)/2+8*cos(on*0.8)+4*sin(on*2.3)";
      break;
    case "pulse":
      z = `1.03+0.035*abs(sin(on*PI/${FPS / 2}))`;
      break;
    case "static":
    case "auto":
      z = "1.0";
  }
  // Supersample 1.5× for smooth sub-pixel motion, then let zoompan produce the W×H output.
  const SW = Math.round(W * 1.5 / 2) * 2;
  const SH = Math.round(H * 1.5 / 2) * 2;
  return [
    `scale=${SW}:${SH}:force_original_aspect_ratio=increase`,
    `crop=${SW}:${SH}`,
    `setsar=1`,
    `zoompan=z='${z}':x='${x}':y='${y}':d=${still ? N : 1}:s=${W}x${H}:fps=${FPS}`,
  ].join(",");
}

export function gradeFilter(g: Grade) {
  switch (g) {
    case "vivid":
      return "eq=saturation=1.35:contrast=1.06";
    case "warm":
      return "colorbalance=rs=.08:gs=.02:bs=-.08:rm=.05:bm=-.05";
    case "cool":
      return "colorbalance=rs=-.06:bs=.08:rm=-.04:bm=.06";
    case "cinematic":
      return "eq=contrast=1.1:saturation=0.85,colorbalance=rs=-.05:bs=.05:rh=.06:bh=-.06";
    case "teal-orange":
      return "colorbalance=rs=-.12:gs=-.02:bs=.12:rh=.12:gh=.02:bh=-.12,eq=saturation=1.15:contrast=1.05";
    case "vintage":
      return "curves=preset=vintage,eq=saturation=0.85";
    case "fade":
      return "curves=all='0/0.08 1/0.92',eq=saturation=0.8";
    case "pastel":
      return "eq=saturation=0.75:brightness=0.04,curves=all='0/0.1 1/1'";
    case "mono":
      return "hue=s=0";
    case "noir":
      return "hue=s=0,eq=contrast=1.4:brightness=-0.03";
    default:
      return "";
  }
}

/** Grade + texture effects for one scene, as a filter chain from [in] to [out]. */
export function effectsChain(theme: Pick<VideoTheme, "grade" | "grain" | "vignette" | "glitch" | "glow" | "letterbox">, inLabel: string, outLabel: string) {
  const parts: string[] = [];
  let cur = inLabel;
  let n = 0;
  const next = () => `fx${n++}`;
  const push = (f: string) => {
    if (!f) return;
    const o = next();
    parts.push(`[${cur}]${f}[${o}]`);
    cur = o;
  };
  push(gradeFilter(theme.grade));
  if (theme.glow) {
    const a = next();
    const b = next();
    const c = next();
    const o = next();
    parts.push(`[${cur}]split[${a}][${b}]`, `[${b}]gblur=sigma=18[${c}]`, `[${a}][${c}]blend=all_mode=screen:all_opacity=0.32[${o}]`);
    cur = o;
  }
  if (theme.glitch) push("rgbashift=rh=-3:bh=3,rgbashift=rh=-16:bh=16:enable='lt(mod(t,1.9),0.09)'");
  if (theme.vignette) push("vignette=PI/5");
  if (theme.grain) push("noise=alls=6:allf=t");
  if (theme.letterbox) push("drawbox=x=0:y=0:w=iw:h=ih*0.09:color=black:t=fill,drawbox=x=0:y=ih*0.91:w=iw:h=ih*0.09:color=black:t=fill");
  parts.push(`[${cur}]format=yuv420p[${outLabel}]`);
  return parts.join(";");
}

// ─── Animated text (motion graphics, title cards) ─────────────────────────

export type TextBlock = { file: string; size: number; color: string; y: number; start: number; boxColor?: string; xOffset?: number };

/** drawtext with an entry animation starting at `start` seconds. `y` is the top of the line in px. */
/**
 * Latin display fonts have no Indic/Arabic letters (they render as boxes). When the text uses one of those scripts,
 * switch to the matching Noto font (installed in the media sandbox); it also contains Latin letters.
 */
export function scriptFont(text: string, pattern: string) {
  const bold = /black|bold|heavy/i.test(pattern) ? ":style=Bold" : "";
  if (/[ऀ-ॿ]/.test(text)) return `Noto Sans Devanagari${bold}`;
  if (/[ঀ-৿]/.test(text)) return `Noto Sans Bengali${bold}`;
  if (/[஀-௿]/.test(text)) return `Noto Sans Tamil${bold}`;
  if (/[ఀ-౿]/.test(text)) return `Noto Sans Telugu${bold}`;
  if (/[઀-૿]/.test(text)) return `Noto Sans Gujarati${bold}`;
  if (/[਀-੿]/.test(text)) return `Noto Sans Gurmukhi${bold}`;
  if (/[؀-ۿ]/.test(text)) return `Noto Sans Arabic${bold}`;
  return pattern;
}

export function drawText(b: TextBlock, fontFile: string, anim: TextAnim, endAt?: number) {
  const s = b.start.toFixed(2);
  const p = `min(1,max(0,(t-${s})/0.45))`;
  const alpha = `if(lt(t,${s}),0,${anim === "pop" ? `min(1,(t-${s})/0.18)` : p})`;
  let x = `(w-text_w)/2${b.xOffset ? `+${b.xOffset}` : ""}`;
  let y = `${b.y}`;
  if (anim === "slide-up") y = `${b.y}+70*pow(1-${p},3)`;
  if (anim === "slide-left") x = `(w-text_w)/2+w*0.35*pow(1-${p},3)`;
  if (anim === "pop") y = `${b.y}-26*sin(PI*min(1,max(0,(t-${s})/0.3)))`;
  const box = b.boxColor ? `:box=1:boxcolor=${b.boxColor}:boxborderw=${Math.round(b.size * 0.45)}` : "";
  const enable = endAt !== undefined ? `:enable='lt(t,${endAt.toFixed(2)})'` : "";
  return (
    `drawtext=fontfile=${fontFile}:textfile=${b.file}:expansion=none:fontsize=${b.size}:fontcolor=${b.color}` +
    `:alpha='${alpha}':x='${x}':y='${y}':shadowcolor=black@0.35:shadowx=0:shadowy=${Math.max(2, Math.round(b.size / 18))}${box}${enable}`
  );
}

/** True when the text needs complex shaping (Indic/Arabic): drawtext can't shape it, libass can. */
export const needsShaping = (text: string) => /[؀-ۿऀ-෿]/.test(text);

/** ffmpeg colour ("0xRRGGBB", "0xRRGGBB@0.9", "white", "black@0.45") → ASS colour + alpha. */
function assColor(c: string): { c: string; a: string } {
  const [col, al] = c.split("@");
  const hex = col === "white" ? "FFFFFF" : col === "black" ? "000000" : col.replace(/^0x|^#/i, "").padStart(6, "0").slice(0, 6);
  const alpha = al === undefined ? 0 : 1 - Math.max(0, Math.min(1, Number(al)));
  return { c: `&H${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}&`.toUpperCase(), a: `&H${Math.round(alpha * 255).toString(16).padStart(2, "0").toUpperCase()}&` };
}

/**
 * Draws text blocks either with drawtext (Latin) or, for scripts that need shaping, as one ASS overlay
 * (`ass=…:shaping=complex`) with the same positions, boxes and entry animations.
 */
export function textRenderer(opts: { shaped: boolean; fontFile: string; family: string; bold: boolean; W: number; H: number }) {
  const events: string[] = [];
  const t = (sec: number) => assTime(Math.max(0, sec));
  return {
    shaped: opts.shaped,
    /** Returns a drawtext filter, or null when the block went into the ASS overlay. */
    draw(b: TextBlock, text: string, anim: TextAnim, endAt?: number): string | null {
      if (!opts.shaped) return drawText(b, opts.fontFile, anim, endAt);
      const x = Math.round(opts.W / 2 + (b.xOffset ?? 0));
      const y = b.y;
      const fg = assColor(b.color);
      const tags = [`\\an8`, `\\fs${Math.round(b.size * 1.1)}`, `\\c${fg.c}`, `\\1a${fg.a}`, `\\xshad0`, `\\yshad${Math.max(2, Math.round(b.size / 18))}`, `\\4c&H000000&`, `\\4a&HA6&`];
      if (b.boxColor) {
        const bx = assColor(b.boxColor);
        tags.push(`\\bord${Math.round(b.size * 0.45)}`, `\\3c${bx.c}`, `\\3a${bx.a}`);
      } else tags.push(`\\bord0`);
      if (anim === "slide-up") tags.push(`\\move(${x},${y + 70},${x},${y},0,450)`, `\\fad(300,0)`);
      else if (anim === "slide-left") tags.push(`\\move(${x + Math.round(opts.W * 0.35)},${y},${x},${y},0,450)`, `\\fad(300,0)`);
      else if (anim === "pop") tags.push(`\\pos(${x},${y})`, `\\fscx70\\fscy70\\t(0,180,\\fscx100\\fscy100)`, `\\fad(180,0)`);
      else tags.push(`\\pos(${x},${y})`, `\\fad(450,0)`);
      events.push(`Dialogue: 0,${t(b.start)},${t(endAt ?? 3600)},${b.boxColor ? "B" : "T"},,0,0,0,,{${tags.join("")}}${assEscape(text)}`);
      return null;
    },
    /** The ASS file for the shaped blocks (null when everything used drawtext). */
    ass(): string | null {
      if (!events.length) return null;
      const style = (name: string, border: number) =>
        `Style: ${name},${opts.family},48,&H00FFFFFF,&H00FFFFFF,&H00000000,&H5A000000,${opts.bold ? -1 : 0},0,0,0,100,100,0,0,${border},0,2,8,0,0,0,1`;
      return `[Script Info]
ScriptType: v4.00+
PlayResX: ${opts.W}
PlayResY: ${opts.H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${style("T", 1)}
${style("B", 3)}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
    },
  };
}
export type TextRenderer = ReturnType<typeof textRenderer>;

export type LayoutInput = {
  layout: SceneLayout;
  headline: string;
  sub?: string;
  bullets?: string[];
  stat?: string;
};

/**
 * Lays out a motion-graphics scene: returns the text files to write and the drawtext filters (in draw order).
 * `files(name, text)` registers a text file and returns its path.
 */
export function layoutScene(
  s: LayoutInput,
  theme: VideoTheme,
  W: number,
  H: number,
  fontFile: string,
  files: (name: string, text: string) => string,
  renderer?: TextRenderer,
): string[] {
  const base = Math.min(W, H);
  const width = W * 0.84;
  const headSize = Math.round(base * (s.layout === "title" || s.layout === "cta" ? 0.095 : 0.078));
  const subSize = Math.round(base * 0.048);
  const out: string[] = [];
  const text = fcolor(theme.text);
  const accent = fcolor(theme.accent);
  const lineGap = 1.22;
  const anim = theme.textAnim;
  const stagger = anim === "typewriter" ? 0.22 : 0.12;
  let t0 = 0.25;

  const block = (lines: string[], size: number, color: string, topY: number, boxColor?: string) => {
    lines.forEach((ln, k) => {
      const a = anim === "typewriter" ? "fade" : anim;
      if (renderer?.shaped) {
        renderer.draw({ file: "", size, color, y: Math.round(topY + k * size * lineGap), start: t0 + k * stagger, boxColor }, ln, a);
        return;
      }
      const f = files(`l${out.length}`, ln);
      out.push(drawText({ file: f, size, color, y: Math.round(topY + k * size * lineGap), start: t0 + k * stagger, boxColor }, fontFile, a));
    });
    t0 += lines.length * stagger + 0.2;
    return topY + lines.length * size * lineGap;
  };

  const head = wrap(s.headline, width, headSize, theme.font, 4);
  const sub = s.sub ? wrap(s.sub, width, subSize, theme.font, 4) : [];

  if (s.layout === "stat" && s.stat) {
    const statSize = Math.round(base * 0.26);
    const statLines = wrap(s.stat, width, statSize, theme.font, 1);
    const total = statSize * 1.1 + head.length * headSize * lineGap + 40;
    let y = (H - total) / 2;
    y = block(statLines, statSize, accent, y) + 20;
    block(head, headSize, text, y);
    return out;
  }
  if (s.layout === "bullets" && s.bullets?.length) {
    const bSize = Math.round(base * 0.052);
    const bullets = s.bullets.slice(0, 4).map((b) => wrap(`• ${b}`, width * 0.95, bSize, theme.font, 2));
    const total = head.length * headSize * lineGap + 50 + bullets.reduce((a, l) => a + l.length * bSize * lineGap + bSize * 0.5, 0);
    let y = Math.max(H * 0.12, (H - total) / 2);
    y = block(head, headSize, accent, y) + 50;
    t0 += 0.3;
    for (const lines of bullets) {
      y = block(lines, bSize, text, y) + bSize * 0.5;
      t0 += 0.35;
    }
    return out;
  }
  if (s.layout === "quote") {
    const qSize = Math.round(base * 0.22);
    const total = qSize * 0.7 + head.length * headSize * lineGap + 30 + sub.length * subSize * lineGap;
    let y = (H - total) / 2;
    block(["“"], qSize, accent, y - qSize * 0.25);
    y += qSize * 0.7;
    y = block(head, headSize, text, y) + 30;
    if (sub.length) block(sub, subSize, accent, y);
    return out;
  }
  if (s.layout === "cta") {
    const total = head.length * headSize * lineGap + 60 + subSize * 2.2;
    let y = (H - total) / 2;
    y = block(head, headSize, text, y) + 70;
    const btn = wrap(s.sub || "Follow for more", width * 0.8, subSize, theme.font, 2);
    block(btn, subSize, fcolor(theme.bg[0]), y, accent);
    return out;
  }
  // title / text
  const total = head.length * headSize * lineGap + (sub.length ? 40 + sub.length * subSize * lineGap : 0);
  let y = (H - total) / 2;
  y = block(head, headSize, s.layout === "title" ? text : accent, y) + 40;
  if (sub.length) block(sub, subSize, s.layout === "title" ? accent : text, y);
  return out;
}

/** Moving gradient background with soft accent shapes for motion-graphics scenes (a lavfi source). */
export function motionBackground(theme: VideoTheme, W: number, H: number, dur: number, i: number) {
  const [c0, c1] = i % 2 ? [theme.bg[1], theme.bg[0]] : theme.bg;
  return `gradients=s=${W}x${H}:c0=${fcolor(c0)}:c1=${fcolor(c1)}:x0=0:y0=0:x1=${W}:y1=${H}:d=${dur.toFixed(2)}:speed=0.012:r=${FPS}`;
}

// ─── Transitions ──────────────────────────────────────────────────────────

export const TRANSITION_SECONDS = 0.5;
export function transitionAt(t: Transition, i: number): string | null {
  if (t === "none") return null;
  if (t === "mixed") return MIXED_TRANSITIONS[i % MIXED_TRANSITIONS.length];
  return t;
}

// ─── Captions (ASS) ───────────────────────────────────────────────────────

const assTime = (s: number) => {
  const cs = Math.max(0, Math.round(s * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const sec = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};
const assEscape = (s: string) => s.replace(/\\/g, "＼").replace(/[{}]/g, "").replace(/\n/g, " ");

export type TimedWord = { text: string; start: number; end: number };

/** Spreads a narration's words over [start, end], weighting by word length. */
export function timeWords(text: string, start: number, end: number): TimedWord[] {
  const words = cleanText(text).split(" ").filter(Boolean);
  if (!words.length) return [];
  const weights = words.map((w) => 1 + w.length * 0.35 + (/[.,!?;:]$/.test(w) ? 1.2 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0.3, end - start);
  let t = start;
  return words.map((w, k) => {
    const d = (weights[k] / total) * span;
    const o = { text: w, start: t, end: t + d };
    t += d;
    return o;
  });
}

/** Builds an .ass subtitle file for word-timed captions in the theme's caption style. */
export function captionsAss(words: TimedWord[], style: CaptionStyle, pos: CaptionPos, theme: Pick<VideoTheme, "font" | "accent" | "text">, W: number, H: number) {
  const base = Math.round(Math.min(W, H) * 0.074);
  const size = style === "minimal" ? Math.round(base * 0.78) : style === "pill" ? Math.round(base * 0.92) : base;
  const align = pos === "top" ? 8 : pos === "middle" ? 5 : 2;
  const marginV = pos === "middle" ? 0 : Math.round(H * (pos === "top" ? 0.11 : style === "pill" ? (W < H ? 0.2 : 0.12) : W < H ? 0.17 : 0.09));
  const font = fontFamily(theme.font);
  const white = acolor(theme.text);
  const accent = acolor(theme.accent);
  const black = "&H00000000";
  const [primary, secondary, outline, back, borderStyle, outlineW, shadow, bold] =
    style === "box"
      ? [white, white, "&H64000000", "&H64000000", 3, Math.round(size * 0.28), 0, -1]
      : style === "pill"
        ? // One word in a dark, slightly transparent box (the box padding is the "outline" width).
          [white, white, "&H50141414", "&H50141414", 3, Math.round(size * 0.36), 0, -1]
      : style === "karaoke"
        ? [accent, white, black, black, 1, Math.max(3, Math.round(size / 14)), 0, -1]
        : style === "neon"
          ? [white, white, accent, accent, 1, Math.max(3, Math.round(size / 12)), 0, -1]
          : style === "minimal"
            ? [white, white, black, "&H80000000", 1, 0, 2, 0]
            : [white, white, black, black, 1, Math.max(4, Math.round(size / 11)), 0, -1];
  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},${size},${primary},${secondary},${outline},${back},${bold},0,0,0,100,100,0,0,${borderStyle},${outlineW},${shadow},${align},${Math.round(W * 0.08)},${Math.round(W * 0.08)},${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const events: string[] = [];
  const ev = (a: number, b: number, text: string) => events.push(`Dialogue: 0,${assTime(a)},${assTime(b)},Cap,,0,0,0,,${text}`);
  const group = style === "pill" ? 1 : style === "pop" ? 2 : style === "karaoke" ? 5 : 4;
  for (let k = 0; k < words.length; k += group) {
    const g = words.slice(k, k + group);
    const a = g[0].start;
    const b = Math.max(g[g.length - 1].end, a + 0.25);
    if (style === "pill") {
      // Hold each word until the next one starts so the pill doesn't flicker between words.
      const next = words[k + 1]?.start;
      ev(a, next && next - a < 0.6 ? Math.max(b, next) : b, `{\\fad(60,0)}${assEscape(g[0].text)}`);
    } else if (style === "pop") {
      ev(a, b, `{\\fscx72\\fscy72\\t(0,110,\\fscx100\\fscy100)\\c${accent}}${assEscape(g.map((w) => w.text).join(" ").toUpperCase())}`);
    } else if (style === "karaoke") {
      ev(a, b, g.map((w) => `{\\k${Math.max(1, Math.round((w.end - w.start) * 100))}}${assEscape(w.text)} `).join("").trim());
    } else if (style === "neon") {
      ev(a, b, `{\\blur5}${assEscape(g.map((w) => w.text).join(" "))}`);
    } else {
      ev(a, b, assEscape(g.map((w) => w.text).join(" ")));
    }
  }
  return header + events.join("\n") + "\n";
}

// ─── Generated music (free, rendered with ffmpeg aevalsrc) ────────────────

type MoodSpec = {
  bpm: number;
  /** Chord roots (Hz) and whether each is minor. */
  chords: [number, boolean][];
  kick: number;
  clap: number;
  hat: number;
  arp: number;
  bass: number;
  pad: number;
  drone?: boolean;
  boom?: boolean;
  ostinato?: boolean;
  crackle?: boolean;
  cutoff: number;
  echo: string;
};

const C3 = 130.81,
  D3 = 146.83,
  E3 = 164.81,
  F3 = 174.61,
  G3 = 196.0,
  A3 = 220.0,
  B3b = 233.08;
const MOODS: Record<Exclude<MusicMood, "none">, MoodSpec> = {
  upbeat: { bpm: 118, chords: [[C3 * 2, false], [G3, false], [A3, true], [F3, false]], kick: 0.85, clap: 0.3, hat: 0.11, arp: 0.07, bass: 0.22, pad: 0.075, cutoff: 7000, echo: "0.8:0.5:60:0.2" },
  happy: { bpm: 108, chords: [[G3, false], [D3 * 2, false], [E3 * 2, true], [C3 * 2, false]], kick: 0.6, clap: 0.22, hat: 0.08, arp: 0.08, bass: 0.18, pad: 0.07, cutoff: 6500, echo: "0.8:0.5:50:0.2" },
  lofi: { bpm: 76, chords: [[A3, true], [F3, false], [C3 * 2, false], [G3, false]], kick: 0.7, clap: 0.18, hat: 0.06, arp: 0.0, bass: 0.2, pad: 0.09, crackle: true, cutoff: 1900, echo: "0.8:0.6:80:0.25" },
  calm: { bpm: 66, chords: [[C3 * 2, false], [A3, true], [F3, false], [G3, false]], kick: 0, clap: 0, hat: 0, arp: 0.035, bass: 0.1, pad: 0.11, cutoff: 3000, echo: "0.8:0.7:120|240:0.3|0.2" },
  corporate: { bpm: 100, chords: [[C3 * 2, false], [A3, true], [F3, false], [G3, false]], kick: 0.5, clap: 0.15, hat: 0.07, arp: 0.07, bass: 0.18, pad: 0.07, cutoff: 6000, echo: "0.8:0.5:60:0.2" },
  cinematic: { bpm: 60, chords: [[A3, true], [F3, false], [C3 * 2, false], [G3, false]], kick: 0, clap: 0, hat: 0, arp: 0, bass: 0.12, pad: 0.11, drone: true, boom: true, cutoff: 2600, echo: "0.8:0.75:150|300:0.35|0.25" },
  suspense: { bpm: 92, chords: [[A3, true], [A3, true], [B3b, false], [A3, true]], kick: 0, clap: 0, hat: 0, arp: 0, bass: 0.1, pad: 0.06, drone: true, ostinato: true, cutoff: 2400, echo: "0.8:0.7:100:0.3" },
};

/**
 * aevalsrc expression for a looping 4-chord progression with optional drums, arpeggio, drone and FX.
 * Variables: 0 chord index, 1 root Hz, 2 third ratio, 3 position in bar, 4 pad envelope. random(8|9) for noise.
 */
export function musicGraph(mood: Exclude<MusicMood, "none">, dur: number, label = "m") {
  const m = MOODS[mood];
  const B = 60 / m.bpm;
  const BAR = 4 * B;
  const pick = (vals: number[]) => `if(eq(ld(0),0),${vals[0]},if(eq(ld(0),1),${vals[1]},if(eq(ld(0),2),${vals[2]},${vals[3]})))`;
  const roots = m.chords.map((c) => +c[0].toFixed(2));
  const thirds = m.chords.map((c) => (c[1] ? 1.1892 : 1.2599));
  const terms: string[] = [];
  terms.push(
    `${m.pad}*ld(4)*(sin(2*PI*ld(1)*t)+0.6*sin(2*PI*ld(1)*1.004*t)+sin(2*PI*ld(1)*ld(2)*t)+sin(2*PI*ld(1)*1.4983*t)+0.5*sin(2*PI*ld(1)*2.002*t))`,
  );
  if (m.bass) terms.push(`${m.bass}*sin(2*PI*ld(1)*0.5*t)*(0.55+0.45*exp(-mod(t,${(B / 2).toFixed(4)})*6))`);
  if (m.kick) terms.push(`${m.kick}*sin(2*PI*(42+110*exp(-mod(t,${B.toFixed(4)})*28))*mod(t,${B.toFixed(4)}))*exp(-mod(t,${B.toFixed(4)})*7)`);
  if (m.clap)
    terms.push(
      `${m.clap}*(random(8)*2-1)*gte(mod(t,${(2 * B).toFixed(4)}),${B.toFixed(4)})*exp(-(mod(t,${(2 * B).toFixed(4)})-${B.toFixed(4)})*18)`,
    );
  if (m.hat) terms.push(`${m.hat}*(random(9)*2-1)*exp(-mod(t+${(B / 2).toFixed(4)},${B.toFixed(4)})*70)`);
  if (m.arp)
    terms.push(
      `${m.arp}*sin(2*PI*ld(1)*2*if(eq(mod(floor(t/${(B / 2).toFixed(4)}),4),0),1,if(eq(mod(floor(t/${(B / 2).toFixed(4)}),4),1),ld(2),if(eq(mod(floor(t/${(B / 2).toFixed(4)}),4),2),1.4983,2)))*t)*exp(-mod(t,${(B / 2).toFixed(4)})*8)`,
    );
  if (m.drone) terms.push(`0.13*sin(2*PI*55*t)+0.07*sin(2*PI*82.41*t)*(0.7+0.3*sin(2*PI*0.1*t))`);
  if (m.boom) terms.push(`0.6*sin(2*PI*(34+40*exp(-mod(t,${(2 * BAR).toFixed(4)})*4))*mod(t,${(2 * BAR).toFixed(4)}))*exp(-mod(t,${(2 * BAR).toFixed(4)})*1.3)`);
  if (m.ostinato)
    terms.push(`0.08*sin(2*PI*220*if(eq(mod(floor(t/${(B / 2).toFixed(4)}),8),7),1.0595,1)*t)*exp(-mod(t,${(B / 2).toFixed(4)})*10)`);
  if (m.crackle) terms.push(`gt(random(8),0.9992)*(random(9)-0.5)*0.5`);
  const expr =
    `st(0,mod(floor(t/${BAR.toFixed(4)}),4));st(1,${pick(roots)});st(2,${pick(thirds)});` +
    `st(3,mod(t,${BAR.toFixed(4)}));st(4,min(1,ld(3)/0.5)*min(1,(${BAR.toFixed(4)}-ld(3))/0.12));` +
    `0.5*(${terms.join("+")})`;
  const d = Math.max(2, dur);
  return (
    `aevalsrc=exprs='${expr}':s=44100:d=${d.toFixed(2)},highpass=f=35,lowpass=f=${m.cutoff},aecho=${m.echo},` +
    `afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, d - 2).toFixed(2)}:d=2,alimiter=limit=0.9,aformat=channel_layouts=stereo[${label}]`
  );
}

/** A soft "whoosh" for transitions. */
export const WHOOSH_GRAPH =
  "anoisesrc=d=0.7:c=pink:a=0.6,bandpass=f=1400:width_type=o:w=2.2,afade=t=in:d=0.32,afade=t=out:st=0.32:d=0.38,volume=0.55,aformat=channel_layouts=stereo[w]";
