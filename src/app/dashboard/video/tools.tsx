"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { createAudio, createEdit, type VideoState } from "@/app/actions/video";
import { CAPTION_STYLES, FONTS, FORMATS, GRADES, MUSIC_MOODS } from "@/lib/video/catalog";
import type { MediaDTO } from "@/lib/media";
import { card, input, label } from "./theme-editor";

function useJobAction(fn: (prev: VideoState, fd: FormData) => Promise<VideoState>) {
  const router = useRouter();
  return useActionState(async (prev: VideoState, fd: FormData) => {
    const r = await fn(prev, fd);
    if (r?.ok) router.push(`/dashboard/video/${r.id}`);
    return r;
  }, undefined);
}

function MediaPicker({ library, value, onChange }: { library: MediaDTO[]; value: string; onChange: (id: string) => void }) {
  if (!library.length) return <p className="text-[12px] text-slate-500">No videos in your media library yet. Upload one in the composer or make one in Create.</p>;
  return (
    <div className="grid max-h-64 grid-cols-3 gap-1.5 overflow-y-auto sm:grid-cols-5 lg:grid-cols-6">
      {library.map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => onChange(m.id)}
          title={m.originalName}
          className={`relative aspect-video overflow-hidden rounded-md bg-black ring-2 ${value === m.id ? "ring-indigo-600" : "ring-transparent"}`}
        >
          <video src={m.url} preload="metadata" muted className="h-full w-full object-cover" />
          <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 text-[10px] text-white">{Math.round(m.duration ?? 0)}s</span>
        </button>
      ))}
    </div>
  );
}

const check = (on: boolean, set: (v: boolean) => void, text: string) => (
  <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-700">
    <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="rounded border-slate-300" />
    {text}
  </label>
);

// ─── Video editor ─────────────────────────────────────────────────────────

export function VideoEditor({ library }: { library: MediaDTO[] }) {
  const [state, action, pending] = useJobAction(createEdit);
  const [e, setE] = useState({
    mediaId: library[0]?.id ?? "",
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    reverse: false,
    reframe: "keep" as "keep" | "9:16" | "16:9" | "1:1" | "4:5",
    fill: "blur" as "blur" | "crop" | "color",
    grade: "none",
    grain: false,
    vignette: false,
    glitch: false,
    glow: false,
    letterbox: false,
    fade: true,
    text: "",
    textPos: "top" as "top" | "middle" | "bottom",
    watermark: "",
    font: "Montserrat:style=ExtraBold",
    accent: "#4F46E5",
    bg: "#111827",
    keepAudio: true,
    denoise: false,
    normalize: true,
    music: "none",
    musicVolume: 20,
    captions: "none",
    captionPos: "bottom" as "bottom" | "middle" | "top",
  });
  const set = <K extends keyof typeof e>(k: K, v: (typeof e)[K]) => setE((x) => ({ ...x, [k]: v }));
  const media = library.find((m) => m.id === e.mediaId);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="payload" value={JSON.stringify(e)} />
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Video</h2>
        <MediaPicker library={library} value={e.mediaId} onChange={(id) => set("mediaId", id)} />
        {media && <video src={media.url} controls preload="metadata" className="mt-3 max-h-72 w-full rounded-lg bg-black" />}
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Cut, speed &amp; frame</h2>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div>
            <span className={label}>Start (s)</span>
            <input type="number" min={0} step={0.1} value={e.trimStart} onChange={(x) => set("trimStart", Math.max(0, +x.target.value))} className={input} />
          </div>
          <div>
            <span className={label}>End (s, 0 = end)</span>
            <input type="number" min={0} step={0.1} value={e.trimEnd} onChange={(x) => set("trimEnd", Math.max(0, +x.target.value))} className={input} />
          </div>
          <div>
            <span className={label}>Speed</span>
            <select value={e.speed} onChange={(x) => set("speed", +x.target.value)} className={input}>
              {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Reframe</span>
            <select value={e.reframe} onChange={(x) => set("reframe", x.target.value as typeof e.reframe)} className={input}>
              <option value="keep">Keep original</option>
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.id}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Fill</span>
            <select value={e.fill} onChange={(x) => set("fill", x.target.value as typeof e.fill)} className={input} disabled={e.reframe === "keep"}>
              <option value="blur">Blurred background</option>
              <option value="crop">Crop to fill</option>
              <option value="color">Solid colour</option>
            </select>
          </div>
          <div className="flex items-end pb-1.5">{check(e.reverse, (v) => set("reverse", v), "Reverse")}</div>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Look &amp; effects</h2>
        <div className="grid gap-2 sm:grid-cols-3">
          <div>
            <span className={label}>Colour grade</span>
            <select value={e.grade} onChange={(x) => set("grade", x.target.value)} className={input}>
              {GRADES.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Font</span>
            <select value={e.font} onChange={(x) => set("font", x.target.value)} className={input}>
              {FONTS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end gap-3 pb-1">
            <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
              <input type="color" value={e.accent} onChange={(x) => set("accent", x.target.value.toUpperCase())} className="h-7 w-9 rounded border border-slate-300" />
              Accent
            </label>
            <label className="flex items-center gap-1.5 text-[12px] text-slate-600">
              <input type="color" value={e.bg} onChange={(x) => set("bg", x.target.value.toUpperCase())} className="h-7 w-9 rounded border border-slate-300" />
              Fill colour
            </label>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
          {check(e.grain, (v) => set("grain", v), "Film grain")}
          {check(e.vignette, (v) => set("vignette", v), "Vignette")}
          {check(e.letterbox, (v) => set("letterbox", v), "Cinema bars")}
          {check(e.glitch, (v) => set("glitch", v), "Glitch")}
          {check(e.glow, (v) => set("glow", v), "Glow")}
          {check(e.fade, (v) => set("fade", v), "Fade in/out")}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_9rem_12rem]">
          <div>
            <span className={label}>Text overlay</span>
            <input value={e.text} onChange={(x) => set("text", x.target.value.slice(0, 200))} placeholder="Wait for the end 👀" className={input} />
          </div>
          <div>
            <span className={label}>Position</span>
            <select value={e.textPos} onChange={(x) => set("textPos", x.target.value as typeof e.textPos)} className={input}>
              <option value="top">Top</option>
              <option value="middle">Middle</option>
              <option value="bottom">Bottom</option>
            </select>
          </div>
          <div>
            <span className={label}>Watermark</span>
            <input value={e.watermark} onChange={(x) => set("watermark", x.target.value.slice(0, 40))} placeholder="@yourhandle" className={input} />
          </div>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Sound &amp; captions</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {check(e.keepAudio, (v) => set("keepAudio", v), "Keep original sound")}
          {check(e.denoise, (v) => set("denoise", v), "Remove background noise")}
          {check(e.normalize, (v) => set("normalize", v), "Normalize loudness (-14 LUFS)")}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          <div>
            <span className={label}>Add music</span>
            <select value={e.music} onChange={(x) => set("music", x.target.value)} className={input}>
              {MUSIC_MOODS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Music volume: {e.musicVolume}%</span>
            <input type="range" min={0} max={100} value={e.musicVolume} onChange={(x) => set("musicVolume", +x.target.value)} className="w-full" disabled={e.music === "none"} />
          </div>
          <div>
            <span className={label}>Auto-captions</span>
            <select value={e.captions} onChange={(x) => set("captions", x.target.value)} className={input}>
              {CAPTION_STYLES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Caption position</span>
            <select value={e.captionPos} onChange={(x) => set("captionPos", x.target.value as typeof e.captionPos)} className={input}>
              <option value="bottom">Bottom</option>
              <option value="middle">Middle</option>
              <option value="top">Top</option>
            </select>
          </div>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">Auto-captions use your Groq or OpenAI key (Whisper). Music is generated for free and ducks under speech.</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button disabled={pending || !e.mediaId} className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
            {pending ? "Starting…" : "✂️ Render edit"}
          </button>
          {state && !state.ok && <p className="text-[12px] text-red-600">{state.error}</p>}
        </div>
      </section>
    </form>
  );
}

// ─── Audio tools ──────────────────────────────────────────────────────────

const MODES = [
  { id: "clean", label: "🧽 Clean up a video's audio", help: "Denoise, enhance voice, normalize, add a music bed." },
  { id: "tts", label: "🗣️ Text to speech", help: "Turn text into a voiceover video (audiogram)." },
  { id: "music", label: "🎵 Generate music", help: "Royalty-free background music, generated for free." },
  { id: "sfx", label: "💥 Sound effect", help: "Describe a sound; ElevenLabs makes it." },
] as const;

export function AudioTools({ library, defaultVoice, hasSfx }: { library: MediaDTO[]; defaultVoice: string | null; hasSfx: boolean }) {
  const [state, action, pending] = useJobAction(createAudio);
  const [a, setA] = useState({
    mode: "clean" as (typeof MODES)[number]["id"],
    mediaId: library[0]?.id ?? "",
    text: "",
    prompt: "",
    mood: "lofi",
    seconds: 30,
    voice: (defaultVoice ? "default" : "espeak") as "default" | "espeak",
    denoise: true,
    enhance: true,
    normalize: true,
    removeSilence: false,
    speed: 1,
    pitch: 0,
    bass: false,
    reverb: false,
    musicBed: "none",
    musicVolume: 18,
    output: "audiogram" as "audiogram" | "video",
    visual: "waves" as "waves" | "bars" | "spectrum",
    title: "",
    format: "9:16",
    accent: "#22D3EE",
    bg: ["#0F172A", "#4C1D95"] as [string, string],
    font: "Montserrat:style=ExtraBold",
  });
  const set = <K extends keyof typeof a>(k: K, v: (typeof a)[K]) => setA((x) => ({ ...x, [k]: v }));
  const keepsTiming = a.mode === "clean" && a.output === "video";

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="payload" value={JSON.stringify({ ...a, mediaId: a.mode === "clean" ? a.mediaId : undefined })} />
      <section className={card}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => set("mode", m.id)}
              className={`rounded-lg p-2.5 text-left ring-1 ${a.mode === m.id ? "bg-indigo-50 ring-2 ring-indigo-600" : "ring-slate-200 hover:bg-slate-50"}`}
            >
              <p className="text-[12px] font-semibold text-slate-900">{m.label}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">{m.help}</p>
            </button>
          ))}
        </div>
        <div className="mt-3">
          {a.mode === "clean" && <MediaPicker library={library} value={a.mediaId} onChange={(id) => set("mediaId", id)} />}
          {a.mode === "tts" && (
            <>
              <textarea value={a.text} onChange={(x) => set("text", x.target.value.slice(0, 4000))} rows={5} placeholder="Type what the voice should say…" className={input} />
              <div className="mt-2 flex gap-3 text-[12px] text-slate-700">
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={a.voice === "default"} onChange={() => set("voice", "default")} disabled={!defaultVoice} />
                  {defaultVoice ? `My voice model (${defaultVoice})` : "My voice model (none chosen)"}
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input type="radio" checked={a.voice === "espeak"} onChange={() => set("voice", "espeak")} />
                  Free robot voice
                </label>
              </div>
            </>
          )}
          {a.mode === "music" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <span className={label}>Mood</span>
                <select value={a.mood} onChange={(x) => set("mood", x.target.value)} className={input}>
                  {MUSIC_MOODS.filter((m) => m.id !== "none").map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className={label}>Length: {a.seconds}s</span>
                <input type="range" min={5} max={300} step={5} value={a.seconds} onChange={(x) => set("seconds", +x.target.value)} className="w-full" />
              </div>
            </div>
          )}
          {a.mode === "sfx" && (
            <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
              <div>
                <span className={label}>Describe the sound</span>
                <input value={a.prompt} onChange={(x) => set("prompt", x.target.value.slice(0, 450))} placeholder="Cinematic whoosh with a deep boom" className={input} />
              </div>
              <div>
                <span className={label}>Length: {a.seconds}s</span>
                <input type="range" min={1} max={22} value={Math.min(22, a.seconds)} onChange={(x) => set("seconds", +x.target.value)} className="w-full" />
              </div>
              {!hasSfx && <p className="text-[12px] text-amber-700 sm:col-span-2">Connect an ElevenLabs key under AI → Models &amp; keys for sound effects.</p>}
            </div>
          )}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Processing</h2>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
          {check(a.denoise, (v) => set("denoise", v), "Remove noise")}
          {check(a.enhance, (v) => set("enhance", v), "Voice enhance (EQ + compressor)")}
          {check(a.normalize, (v) => set("normalize", v), "Normalize loudness")}
          {check(a.bass, (v) => set("bass", v), "Bass boost")}
          {check(a.reverb, (v) => set("reverb", v), "Reverb")}
          {!keepsTiming && check(a.removeSilence, (v) => set("removeSilence", v), "Cut silences")}
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-4">
          {!keepsTiming && (
            <>
              <div>
                <span className={label}>Speed: {a.speed}×</span>
                <input type="range" min={0.5} max={2} step={0.05} value={a.speed} onChange={(x) => set("speed", +x.target.value)} className="w-full" />
              </div>
              <div>
                <span className={label}>
                  Pitch: {a.pitch > 0 ? "+" : ""}
                  {a.pitch} semitones
                </span>
                <input type="range" min={-12} max={12} value={a.pitch} onChange={(x) => set("pitch", +x.target.value)} className="w-full" />
              </div>
            </>
          )}
          {a.mode !== "music" && (
            <>
              <div>
                <span className={label}>Music bed</span>
                <select value={a.musicBed} onChange={(x) => set("musicBed", x.target.value)} className={input}>
                  {MUSIC_MOODS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className={label}>Bed volume: {a.musicVolume}%</span>
                <input type="range" min={0} max={100} value={a.musicVolume} onChange={(x) => set("musicVolume", +x.target.value)} className="w-full" disabled={a.musicBed === "none"} />
              </div>
            </>
          )}
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Output</h2>
        {a.mode === "clean" && (
          <div className="mb-3 flex gap-3 text-[12px] text-slate-700">
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" checked={a.output === "video"} onChange={() => set("output", "video")} />
              Same video with the cleaned sound
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input type="radio" checked={a.output === "audiogram"} onChange={() => set("output", "audiogram")} />
              Audiogram (waveform video)
            </label>
          </div>
        )}
        {(a.mode !== "clean" || a.output === "audiogram") && (
          <div className="grid gap-2 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <span className={label}>Title on the video</span>
              <input value={a.title} onChange={(x) => set("title", x.target.value.slice(0, 120))} placeholder="Episode 12: pricing secrets" className={input} />
            </div>
            <div>
              <span className={label}>Visualizer</span>
              <select value={a.visual} onChange={(x) => set("visual", x.target.value as typeof a.visual)} className={input}>
                <option value="waves">Waveform</option>
                <option value="bars">Frequency bars</option>
                <option value="spectrum">Spectrum</option>
              </select>
            </div>
            <div>
              <span className={label}>Format</span>
              <select value={a.format} onChange={(x) => set("format", x.target.value)} className={input}>
                {FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.id}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-4">
              {(["accent", "bg0", "bg1"] as const).map((k) => (
                <label key={k} className="flex items-center gap-1.5 text-[12px] text-slate-600">
                  <input
                    type="color"
                    value={k === "accent" ? a.accent : a.bg[k === "bg0" ? 0 : 1]}
                    onChange={(x) => {
                      const v = x.target.value.toUpperCase();
                      if (k === "accent") set("accent", v);
                      else set("bg", k === "bg0" ? [v, a.bg[1]] : [a.bg[0], v]);
                    }}
                    className="h-7 w-9 rounded border border-slate-300"
                  />
                  {k === "accent" ? "Wave colour" : k === "bg0" ? "Background 1" : "Background 2"}
                </label>
              ))}
            </div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button disabled={pending} className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
            {pending ? "Starting…" : "🎧 Process"}
          </button>
          {state && !state.ok && <p className="text-[12px] text-red-600">{state.error}</p>}
        </div>
      </section>
    </form>
  );
}
