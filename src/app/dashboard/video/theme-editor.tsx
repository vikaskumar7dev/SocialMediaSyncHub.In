"use client";

import { CAPTION_STYLES, FONTS, GRADES, MOTIONS, MUSIC_MOODS, TEXT_ANIMS, TRANSITIONS, fontFamily, type VideoTheme } from "@/lib/video/catalog";

export const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";
export const label = "mb-1 block text-[12px] font-medium text-slate-600";
export const card = "rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200";

const TRANSITION_LABEL: Record<string, string> = {
  none: "Hard cut",
  mixed: "Mixed (varied)",
  fade: "Cross-fade",
  fadeblack: "Dip to black",
  fadewhite: "Flash white",
  dissolve: "Dissolve",
  slideleft: "Slide",
  slideup: "Slide up",
  smoothleft: "Smooth push",
  wipeleft: "Wipe",
  circleopen: "Circle reveal",
  radial: "Radial wipe",
  zoomin: "Zoom",
  pixelize: "Pixelate",
  hblur: "Blur",
  squeezev: "Squeeze",
  diagtl: "Diagonal",
};

/** Small 9:16 preview of a theme (colours, font name, caption style). */
export function ThemeSwatch({ theme, active, onClick }: { theme: VideoTheme; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group flex flex-col overflow-hidden rounded-lg text-left ring-2 transition ${active ? "ring-indigo-600" : "ring-transparent hover:ring-slate-300"}`}
    >
      <div className="relative aspect-[9/12] w-full p-2" style={{ background: `linear-gradient(160deg, ${theme.bg[0]}, ${theme.bg[1]})` }}>
        <p className="text-[13px] leading-tight font-extrabold" style={{ color: theme.text }}>
          Your hook here
        </p>
        <span className="mt-1 inline-block h-1 w-8 rounded" style={{ background: theme.accent }} />
        <p className="absolute right-2 bottom-2 left-2 rounded px-1 text-center text-[10px] font-bold" style={{ color: theme.captionStyle === "karaoke" ? theme.accent : "#fff", background: theme.captionStyle === "box" ? "rgba(0,0,0,.45)" : "transparent", textShadow: "0 0 3px #000" }}>
          {theme.captionStyle === "none" ? "" : "captions look"}
        </p>
      </div>
      <div className="bg-white px-2 py-1">
        <p className="truncate text-[12px] font-semibold text-slate-800">{theme.name}</p>
        <p className="truncate text-[10px] text-slate-500">
          {fontFamily(theme.font)} · {theme.music === "none" ? "no music" : theme.music}
        </p>
      </div>
    </button>
  );
}

export function ThemeEditor({ theme, onChange }: { theme: VideoTheme; onChange: (t: VideoTheme) => void }) {
  const set = <K extends keyof VideoTheme>(k: K, v: VideoTheme[K]) => onChange({ ...theme, [k]: v });
  const toggle = (k: "grain" | "vignette" | "letterbox" | "glitch" | "glow" | "progressBar" | "whoosh", text: string) => (
    <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-700">
      <input type="checkbox" checked={theme[k]} onChange={(e) => set(k, e.target.checked)} className="rounded border-slate-300" />
      {text}
    </label>
  );
  const colorField = (text: string, value: string, apply: (v: string) => void) => (
    <label className="flex items-center gap-2 text-[12px] text-slate-600">
      <input type="color" value={value} onChange={(e) => apply(e.target.value.toUpperCase())} className="h-7 w-9 cursor-pointer rounded border border-slate-300" />
      {text}
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3">
        {colorField("Background 1", theme.bg[0], (v) => set("bg", [v, theme.bg[1]]))}
        {colorField("Background 2", theme.bg[1], (v) => set("bg", [theme.bg[0], v]))}
        {colorField("Accent", theme.accent, (v) => set("accent", v))}
        {colorField("Text", theme.text, (v) => set("text", v))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <span className={label}>Font</span>
          <select value={theme.font} onChange={(e) => set("font", e.target.value)} className={input}>
            {FONTS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Captions</span>
          <select value={theme.captionStyle} onChange={(e) => set("captionStyle", e.target.value as VideoTheme["captionStyle"])} className={input}>
            {CAPTION_STYLES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Caption position</span>
          <select value={theme.captionPos} onChange={(e) => set("captionPos", e.target.value as VideoTheme["captionPos"])} className={input}>
            <option value="bottom">Bottom</option>
            <option value="middle">Middle</option>
            <option value="top">Top</option>
          </select>
        </div>
        <div>
          <span className={label}>Text animation</span>
          <select value={theme.textAnim} onChange={(e) => set("textAnim", e.target.value as VideoTheme["textAnim"])} className={input}>
            {TEXT_ANIMS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Transition</span>
          <select value={theme.transition} onChange={(e) => set("transition", e.target.value as VideoTheme["transition"])} className={input}>
            {TRANSITIONS.map((t) => (
              <option key={t} value={t}>
                {TRANSITION_LABEL[t] ?? t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Camera motion</span>
          <select value={theme.motion} onChange={(e) => set("motion", e.target.value as VideoTheme["motion"])} className={input}>
            {MOTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Colour grade</span>
          <select value={theme.grade} onChange={(e) => set("grade", e.target.value as VideoTheme["grade"])} className={input}>
            {GRADES.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Music (generated, free)</span>
          <select value={theme.music} onChange={(e) => set("music", e.target.value as VideoTheme["music"])} className={input}>
            {MUSIC_MOODS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Music volume: {theme.musicVolume}%</span>
          <input
            type="range"
            min={0}
            max={100}
            value={theme.musicVolume}
            onChange={(e) => set("musicVolume", +e.target.value)}
            className="w-full"
            disabled={theme.music === "none"}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {toggle("grain", "Film grain")}
        {toggle("vignette", "Vignette")}
        {toggle("letterbox", "Cinema bars")}
        {toggle("glitch", "Glitch")}
        {toggle("glow", "Glow")}
        {toggle("progressBar", "Progress bar")}
        {toggle("whoosh", "Whoosh on transitions")}
      </div>
      <div>
        <span className={label}>Watermark (optional)</span>
        <input value={theme.watermark} onChange={(e) => set("watermark", e.target.value.slice(0, 40))} placeholder="@yourhandle" className={input} />
      </div>
    </div>
  );
}
