"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { importAudio } from "@/app/actions/audio-import";
import { createSeries, editSeriesAudio, renderSeriesParts, resplitSeries, saveSeriesPart, type SeriesState } from "@/app/actions/series";
import { uploadAudioFile } from "../social/compose/media-picker";
import { FORMATS, LANGUAGES, TEMPLATES, THEMES, VISUAL_SOURCES } from "@/lib/video/catalog";
import { TemplatePreview } from "./template-preview";
import type { MediaDTO } from "@/lib/media";
import { card, input, label } from "./theme-editor";

type ModelOpt = { ref: string; label: string; group: string };
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const HOOK_STYLES = [
  { id: "cliffhanger", label: "Cliffhanger", hint: "Stops right before a reveal" },
  { id: "question", label: "Question", hint: "Makes viewers guess what's next" },
  { id: "teaser", label: "Teaser", hint: "Previews the next part" },
] as const;

function Msg({ s }: { s: SeriesState }) {
  if (!s) return null;
  return <p className={`text-[12px] ${s.ok ? "text-emerald-700" : "text-red-600"}`}>{s.ok ? s.message : s.error}</p>;
}

// ─── Create (Video Studio tab) ────────────────────────────────────────────

export function SeriesCreator({ audio, scriptModels }: { audio: MediaDTO[]; scriptModels: ModelOpt[] }) {
  const router = useRouter();
  const [files, setFiles] = useState(audio);
  const [mediaId, setMediaId] = useState(audio[0]?.id ?? "");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("Hindi");
  const [partSeconds, setPartSeconds] = useState(75);
  const [hookStyle, setHookStyle] = useState<(typeof HOOK_STYLES)[number]["id"]>("cliffhanger");
  const [scriptModel, setScriptModel] = useState("");
  const [upload, setUpload] = useState<{ pct: number; error?: string } | null>(null);
  const [state, action, pending] = useActionState(async (prev: SeriesState, fd: FormData) => {
    const r = await createSeries(prev, fd);
    if (r?.ok && r.id) router.push(`/dashboard/video/${r.id}`);
    return r;
  }, undefined);
  const chosen = files.find((f) => f.id === mediaId);
  const [from, setFrom] = useState<"upload" | "link">("upload");
  const [link, setLink] = useState("");
  const [importError, setImportError] = useState("");
  const [importing, startImport] = useTransition();

  function importLink() {
    const url = link.trim();
    if (!/^https?:\/\/\S+$/i.test(url) || importing) return;
    setImportError("");
    startImport(async () => {
      const r = await importAudio(url);
      if (!r.ok) return setImportError(r.error);
      setFiles((x) => [r.media, ...x.filter((f) => f.id !== r.media.id)]);
      setMediaId(r.media.id);
      if (!name) setName(r.media.originalName.replace(/\.[^.]+$/, "").slice(0, 80));
      setLink("");
    });
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setUpload({ pct: 0 });
    try {
      const m = await uploadAudioFile(f, (pct) => setUpload({ pct }));
      const dto = { ...m, createdAt: new Date().toISOString() } as MediaDTO;
      setFiles((x) => [dto, ...x]);
      setMediaId(m.id);
      if (!name) setName(f.name.replace(/\.[^.]+$/, "").slice(0, 80));
      setUpload(null);
    } catch (e) {
      setUpload({ pct: 0, error: e instanceof Error ? e.message : "Upload failed." });
    }
  }

  return (
    <form action={action} className={`${card} space-y-4`}>
      <input type="hidden" name="payload" value={JSON.stringify({ audioMediaId: mediaId, name, language, partSeconds, hookStyle, scriptModel })} />
      <div>
        <h2 className="text-sm font-semibold text-slate-900">📚 Story series from your audio</h2>
        <p className="text-[12px] text-slate-500">
          Upload a long story recording (up to 3 hours). It is transcribed, cut into parts at cliffhanger moments, and each part gets a title, script, subtitles
          and an end hook so viewers wait for the next part. You can override any of it, edit the audio with a prompt, then render each part as a video with
          your own voice.
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className={label}>Story audio</span>
          <div className="mb-1 flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
            {(
              [
                ["upload", "Upload file"],
                ["link", "From a link (YouTube…)"],
              ] as const
            ).map(([v, t]) => (
              <button
                key={v}
                type="button"
                onClick={() => setFrom(v)}
                className={`rounded-md px-2 py-0.5 font-medium ${from === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        {from === "link" ? (
          <div className="space-y-1 rounded-lg border-2 border-dashed border-slate-300 p-3">
            <div className="flex gap-2">
              <input
                type="url"
                className={input}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    importLink();
                  }
                }}
                placeholder="https://www.youtube.com/watch?v=… (or Instagram, Facebook, a direct MP3 link…)"
                disabled={importing}
              />
              <button
                type="button"
                onClick={importLink}
                disabled={importing || !/^https?:\/\/\S+$/i.test(link.trim())}
                className="shrink-0 rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
              >
                {importing ? "Downloading…" : "Get MP3"}
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {importing
                ? "Downloading the audio and converting it to MP3. Long stories can take a few minutes; keep this page open."
                : "Only the sound is downloaded (mono MP3, up to 3 hours) and saved to your uploads. Use links you have the rights to."}
            </p>
            {importError && <p className="text-[12px] text-red-600">{importError}</p>}
          </div>
        ) : (
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 px-4 py-4 text-center hover:border-indigo-400">
          <span className="text-[13px] font-medium text-slate-700">
            {upload && !upload.error ? `Uploading… ${upload.pct}%` : "Upload MP3, M4A, WAV or OGG"}
          </span>
          <span className="text-[11px] text-slate-500">Large files upload straight to storage.</span>
          <input
            type="file"
            accept="audio/*,.mp3,.m4a,.wav,.ogg"
            className="sr-only"
            disabled={!!upload && !upload.error}
            onChange={(e) => onFile(e.target.files?.[0])}
          />
        </label>
        )}
        {from === "upload" && upload?.error && <p className="mt-1 text-[12px] text-red-600">{upload.error}</p>}
        {files.length > 0 && (
          <select className={`${input} mt-2`} value={mediaId} onChange={(e) => setMediaId(e.target.value)}>
            {files.map((f) => (
              <option key={f.id} value={f.id}>
                {f.originalName}
                {f.duration ? ` · ${mmss(f.duration)}` : ""}
              </option>
            ))}
          </select>
        )}
        {chosen && (
          <div className="mt-2 flex items-center gap-2">
            <audio src={chosen.url} controls preload="none" className="min-w-0 flex-1" />
            <a
              href={chosen.url}
              download={chosen.originalName}
              className="shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
            >
              ⬇ Download MP3
            </a>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={label}>Series name (shown on end cards)</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="12 Chabiyan" />
        </label>
        <label>
          <span className={label}>Language of the story</span>
          <select className={input} value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={label}>Length of each part: {partSeconds} s</span>
          <input type="range" min={30} max={180} step={5} value={partSeconds} onChange={(e) => setPartSeconds(Number(e.target.value))} className="w-full" />
          <span className="text-[11px] text-slate-500">
            {chosen?.duration ? `≈ ${Math.max(1, Math.round(chosen.duration / partSeconds))} parts` : "Parts end on a strong moment, so lengths vary a little."}
          </span>
        </label>
        <label>
          <span className={label}>Script model (for cut points and hooks)</span>
          <select className={input} value={scriptModel} onChange={(e) => setScriptModel(e.target.value)}>
            <option value="">Default writing model</option>
            {scriptModels
              .filter((m) => m.ref)
              .map((m) => (
                <option key={m.ref} value={m.ref}>
                  {m.group} · {m.label}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div>
        <span className={label}>End-of-part hook</span>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {HOOK_STYLES.map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => setHookStyle(h.id)}
              className={`rounded-lg px-3 py-2 text-left ring-1 ${hookStyle === h.id ? "bg-indigo-50 ring-indigo-500" : "ring-slate-200 hover:bg-slate-50"}`}
            >
              <span className="block text-[13px] font-medium text-slate-900">{h.label}</span>
              <span className="text-[11px] text-slate-500">{h.hint}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          className="inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          disabled={pending || !mediaId || !name.trim()}
        >
          {pending ? "Starting…" : "Split into parts"}
        </button>
        <p className="text-[11px] text-slate-500">Needs a Groq (free) or OpenAI key for transcription.</p>
      </div>
      <Msg s={state} />
    </form>
  );
}

// ─── Series page: review parts, edit audio, render ────────────────────────

export type PartView = {
  index: number;
  title: string;
  summary: string;
  start: number;
  end: number;
  script: string;
  transcript: string;
  subtitles: string;
  hook: string;
  job?: { id: string; status: string; progress: number; message: string | null; mediaId?: string; error?: string | null };
};

export function SeriesEditor(props: {
  id: string;
  busy: boolean;
  language: string;
  partSeconds: number;
  hookStyle: string;
  parts: PartView[];
  versions: { mediaId: string; label: string; current: boolean }[];
  edits: { prompt: string; summary?: string; error?: string; at: string }[];
  videoModels: ModelOpt[];
  images: MediaDTO[];
  /** The user's own templates and themes (e.g. made from a reference video). */
  myTemplates?: (typeof TEMPLATES)[number][];
  myThemes?: (typeof THEMES)[number][];
}) {
  const storyTemplates = [...(props.myTemplates ?? []), ...TEMPLATES];
  const allThemes = [...(props.myThemes ?? []), ...THEMES];
  const [templateId, setTemplateId] = useState(storyTemplates[0].id);
  const t = storyTemplates.find((x) => x.id === templateId) ?? storyTemplates[0];
  const [format, setFormat] = useState<string>(t.format);
  const [source, setSource] = useState<string>(t.source);
  const [videoModel, setVideoModel] = useState("");
  const [voice, setVoice] = useState<"default" | "espeak" | "none">("default");
  const [artStyle, setArtStyle] = useState(t.artStyle ?? "");
  const [characterId, setCharacterId] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [renderState, renderAction, rendering] = useActionState(renderSeriesParts, undefined);
  const [editState, editAction, editing] = useActionState(editSeriesAudio, undefined);
  const [splitState, splitAction, splitting] = useActionState(resplitSeries, undefined);
  const needsVideo = source === "ai-video" || source === "ai-image-video";
  const sources = VISUAL_SOURCES.filter((s) => s.id !== "library");

  function pickTemplate(id: string) {
    const nt = storyTemplates.find((x) => x.id === id) ?? storyTemplates[0];
    setTemplateId(nt.id);
    setFormat(nt.format);
    setSource(nt.source === "library" ? "motion" : nt.source);
    setArtStyle(nt.artStyle ?? "");
  }
  const toggle = (k: number) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : p.length >= 3 ? p : [...p, k]));

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={`${card} space-y-2`}>
          <h2 className="text-sm font-semibold text-slate-900">✏️ Edit the audio with a prompt</h2>
          <form action={editAction} className="space-y-2">
            <input type="hidden" name="id" value={props.id} />
            <textarea
              name="prompt"
              rows={3}
              className={input}
              placeholder={`e.g. "Remove 2:10 to 2:25", "cut the part where he talks about the weather", "add soft suspense music", "remove long pauses and denoise", "after the first sentence add: यह कहानी सच्ची घटना पर आधारित है"`}
            />
            <div className="flex items-center gap-2">
              <button className="rounded-lg bg-slate-900 px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-60" disabled={editing || props.busy}>
                {editing ? "Starting…" : "Apply edit"}
              </button>
              <span className="text-[11px] text-slate-500">Saved as a new version; the story is re-split after.</span>
            </div>
            <Msg s={editState} />
          </form>
          {props.edits.length > 0 && (
            <ul className="space-y-1 border-t border-slate-100 pt-2 text-[12px]">
              {props.edits.map((e, k) => (
                <li key={k} className={e.error ? "text-red-600" : "text-slate-600"}>
                  “{e.prompt.slice(0, 80)}” → {e.error ?? e.summary ?? "done"}
                </li>
              ))}
            </ul>
          )}
          {props.versions.length > 1 && (
            <form action={splitAction} className="flex items-center gap-2 border-t border-slate-100 pt-2">
              <input type="hidden" name="id" value={props.id} />
              <select name="mediaId" className={input} defaultValue={props.versions.find((v) => v.current)?.mediaId}>
                {props.versions.map((v) => (
                  <option key={v.mediaId} value={v.mediaId}>
                    {v.label}
                    {v.current ? " (in use)" : ""}
                  </option>
                ))}
              </select>
              <button
                className="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-medium ring-1 ring-slate-300 disabled:opacity-60"
                disabled={splitting || props.busy}
              >
                Use version
              </button>
            </form>
          )}
        </section>

        <section className={`${card} space-y-2`}>
          <h2 className="text-sm font-semibold text-slate-900">✂️ Parts</h2>
          <form action={splitAction} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <input type="hidden" name="id" value={props.id} />
            <label>
              <span className={label}>Part length (s)</span>
              <input name="partSeconds" type="number" min={30} max={180} defaultValue={props.partSeconds} className={input} />
            </label>
            <label>
              <span className={label}>Hook style</span>
              <select name="hookStyle" defaultValue={props.hookStyle} className={input}>
                {HOOK_STYLES.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
              </select>
            </label>
            <button className="rounded-lg px-3 py-1.5 text-[12px] font-medium ring-1 ring-slate-300 disabled:opacity-60" disabled={splitting || props.busy}>
              Split again
            </button>
          </form>
          <Msg s={splitState} />
          <p className="text-[11px] text-slate-500">Splitting again replaces your part overrides. Transcription is reused.</p>
        </section>
      </div>

      <section className={`${card} space-y-3`}>
        <h2 className="text-sm font-semibold text-slate-900">🎬 Render settings</h2>
        <div className="flex gap-3">
          <TemplatePreview theme={allThemes.find((x) => x.id === t.themeId) ?? THEMES[0]} language={props.language} emoji={t.emoji} className="w-20" />
          <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label>
              <span className={label}>Template</span>
              <select className={input} value={templateId} onChange={(e) => pickTemplate(e.target.value)}>
                {storyTemplates.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.emoji} {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={label}>Format</span>
              <select className={input} value={format} onChange={(e) => setFormat(e.target.value)}>
                {FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={label}>Visuals</span>
              <select className={input} value={source} onChange={(e) => setSource(e.target.value)}>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={label}>End-card voice</span>
              <select className={input} value={voice} onChange={(e) => setVoice(e.target.value as typeof voice)}>
                <option value="default">My voice model</option>
                <option value="espeak">Free voice</option>
                <option value="none">Silent (text only)</option>
              </select>
            </label>
          </div>
        </div>
        {needsVideo && (
          <label className="block">
            <span className={label}>Video model (falls back to your other video models if it fails)</span>
            <select className={input} value={videoModel} onChange={(e) => setVideoModel(e.target.value)}>
              <option value="">Choose…</option>
              {props.videoModels.map((m) => (
                <option key={m.ref} value={m.ref}>
                  {m.group} · {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {(source === "ai-image" || source === "ai-image-video" || source === "ai-video") && (
          <div className="grid gap-3 lg:grid-cols-2">
            <label>
              <span className={label}>Art style (every picture)</span>
              <textarea className={input} rows={2} value={artStyle} onChange={(e) => setArtStyle(e.target.value)} maxLength={600} />
            </label>
            <div>
              <span className={label}>Character reference (optional)</span>
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                {props.images.slice(0, 24).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCharacterId(characterId === m.id ? "" : m.id)}
                    className={`h-12 w-12 overflow-hidden rounded ring-2 ${characterId === m.id ? "ring-indigo-600" : "ring-transparent"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={m.url} alt={m.originalName} className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        <form action={renderAction} className="flex flex-wrap items-center gap-2">
          <input
            type="hidden"
            name="payload"
            value={JSON.stringify({ id: props.id, parts: picked, templateId, format, source, videoModel, voice, artStyle, characterMediaId: characterId })}
          />
          <button
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
            disabled={rendering || props.busy || !picked.length}
          >
            {rendering
              ? "Starting…"
              : picked.length
                ? `Render part${picked.length > 1 ? "s" : ""} ${picked.map((k) => k + 1).join(", ")}`
                : "Tick up to 3 parts below"}
          </button>
          <span className="text-[11px] text-slate-500">Your recording is the voiceover; captions use its real timing; the end card shows the hook.</span>
          <Msg s={renderState} />
        </form>
      </section>

      <ol className="space-y-3">
        {props.parts.map((p) => (
          <PartCard key={`${props.id}-${p.index}-${p.start}`} id={props.id} part={p} picked={picked.includes(p.index)} onPick={() => toggle(p.index)} />
        ))}
      </ol>
    </div>
  );
}

function PartCard({ id, part, picked, onPick }: { id: string; part: PartView; picked: boolean; onPick: () => void }) {
  const [title, setTitle] = useState(part.title);
  const [script, setScript] = useState(part.script);
  const [subtitles, setSubtitles] = useState(part.subtitles || part.transcript);
  const [hook, setHook] = useState(part.hook);
  const [open, setOpen] = useState(false);
  const [state, action, saving] = useActionState(saveSeriesPart, undefined);
  const j = part.job;
  return (
    <li className={`${card} space-y-2`}>
      <div className="flex flex-wrap items-center gap-2">
        <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Select part ${part.index + 1}`} className="h-4 w-4" />
        <span className="rounded bg-slate-900 px-1.5 text-[11px] font-semibold text-white">Part {part.index + 1}</span>
        <input
          className="min-w-0 flex-1 rounded border-0 bg-transparent px-1 text-[14px] font-semibold text-slate-900 focus:ring-1 focus:ring-indigo-300"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <span className="text-[11px] text-slate-500">
          {mmss(part.start)}–{mmss(part.end)} · {Math.round(part.end - part.start)} s
        </span>
      </div>
      <p className="text-[12px] text-slate-600">{part.summary}</p>
      <label className="block">
        <span className={label}>🪝 End hook</span>
        <input className={input} value={hook} onChange={(e) => setHook(e.target.value)} maxLength={200} />
      </label>
      <button type="button" className="text-[12px] font-medium text-indigo-700" onClick={() => setOpen(!open)}>
        {open ? "Hide" : "Show"} script & subtitles
      </button>
      {open && (
        <div className="grid gap-2 lg:grid-cols-2">
          <label>
            <span className={label}>Story script (guides the pictures and on-screen text)</span>
            <textarea className={input} rows={8} value={script} onChange={(e) => setScript(e.target.value)} />
          </label>
          <label>
            <span className={label}>Subtitles: one line per sentence (fix words; keep the line count)</span>
            <textarea className={`${input} font-mono text-[12px]`} rows={8} value={subtitles} onChange={(e) => setSubtitles(e.target.value)} />
          </label>
        </div>
      )}
      <form action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="payload" value={JSON.stringify({ id, index: part.index, title, script, subtitles, hook })} />
        <button className="rounded-lg px-3 py-1 text-[12px] font-medium ring-1 ring-slate-300 disabled:opacity-60" disabled={saving}>
          {saving ? "Saving…" : "Save part"}
        </button>
        <Msg s={state} />
        {j && (
          <a href={`/dashboard/video/${j.id}`} className={`ml-auto text-[12px] ${j.status === "FAILED" ? "text-red-600" : "text-indigo-700"}`}>
            {j.status === "DONE"
              ? "▶ Video ready"
              : j.status === "FAILED"
                ? `Failed: ${(j.error ?? "").slice(0, 80)}`
                : `${j.message ?? "Queued"} · ${j.progress}%`}
          </a>
        )}
      </form>
      {j?.mediaId && <video src={`/api/media/${j.mediaId}`} controls preload="metadata" className="max-h-80 rounded-lg bg-black" />}
    </li>
  );
}
