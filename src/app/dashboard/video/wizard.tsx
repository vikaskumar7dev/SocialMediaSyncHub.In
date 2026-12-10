"use client";

import { useActionState, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createVideo, savePreset, type PresetState, type VideoState } from "@/app/actions/video";
import {
  FORMATS,
  LANGUAGES,
  SKILLS,
  TEMPLATES,
  THEMES,
  VISUAL_SOURCES,
  type Format,
  type VideoTemplate,
  type VideoTheme,
  type VisualSource,
} from "@/lib/video/catalog";
import type { MediaDTO } from "@/lib/media";
import type { ScriptModelOption, VideoModelOption } from "@/lib/video/providers";
import { ThemeEditor, ThemeSwatch, card, input, label } from "./theme-editor";
import { TemplatePreview } from "./template-preview";

export type MyPreset = { id: string; kind: "theme" | "template" | "skill"; name: string; data: Record<string, unknown> };

const LENGTHS = [15, 20, 30, 45, 60, 90, 120];
const stripId = <T extends { id: string }>(t: T): Omit<T, "id"> => {
  const rest: Partial<T> = { ...t };
  delete rest.id;
  return rest as Omit<T, "id">;
};

export function VideoWizard({
  presets,
  library,
  videoModels,
  scriptModels,
  hasStock,
  hasImage,
  defaultVoice,
}: {
  presets: MyPreset[];
  library: MediaDTO[];
  videoModels: VideoModelOption[];
  scriptModels: ScriptModelOption[];
  hasStock: boolean;
  hasImage: boolean;
  defaultVoice: string | null;
}) {
  const router = useRouter();
  const myTemplates = presets.filter((p) => p.kind === "template").map((p) => ({ ...(p.data as unknown as VideoTemplate), id: p.id, name: p.name }));
  const myThemes = presets.filter((p) => p.kind === "theme").map((p) => ({ ...(p.data as unknown as VideoTheme), id: p.id, name: p.name }));
  const mySkills = presets.filter((p) => p.kind === "skill").map((p) => ({ id: p.id, name: p.name, emoji: String(p.data.emoji ?? "🧠"), instructions: String(p.data.instructions ?? "") }));
  const allThemes = [...THEMES, ...myThemes];
  const allSkills = [...SKILLS, ...mySkills];

  const first = TEMPLATES[0];
  const [templateId, setTemplateId] = useState(first.id);
  const [topic, setTopic] = useState("");
  const [ownScript, setOwnScript] = useState(false);
  const [script, setScript] = useState("");
  const [cta, setCta] = useState("");
  const [language, setLanguage] = useState(first.language ?? "English");
  const [skillId, setSkillId] = useState(first.skillId);
  const [scriptModel, setScriptModel] = useState("");
  const [source, setSource] = useState<VisualSource>(hasStock ? first.source : "motion");
  const [videoModel, setVideoModel] = useState(videoModels[0]?.ref ?? "");
  const [libraryIds, setLibraryIds] = useState<string[]>([]);
  const [artStyle, setArtStyle] = useState(first.artStyle ?? "");
  const [characterId, setCharacterId] = useState("");
  const [format, setFormat] = useState<Format>(first.format);
  const [seconds, setSeconds] = useState(first.seconds);
  const [titleCard, setTitleCard] = useState(first.titleCard);
  const [themeId, setThemeId] = useState(first.themeId);
  const [theme, setTheme] = useState<VideoTheme>(stripId(THEMES.find((t) => t.id === first.themeId)!) as VideoTheme);
  const [customize, setCustomize] = useState(false);
  const [voice, setVoice] = useState<"default" | "espeak" | "none">(defaultVoice ? "default" : "espeak");
  const [themeName, setThemeName] = useState("");

  const [state, action, pending] = useActionState(async (prev: VideoState, fd: FormData) => {
    const r = await createVideo(prev, fd);
    if (r?.ok) router.push(`/dashboard/video/${r.id}`);
    return r;
  }, undefined);
  const [saved, saveAction, saving] = useActionState<PresetState, FormData>(savePreset, undefined);

  const template = [...TEMPLATES, ...myTemplates].find((t) => t.id === templateId) ?? first;
  function pickTemplate(t: VideoTemplate) {
    setTemplateId(t.id);
    setFormat(t.format);
    setSeconds(t.seconds);
    setTitleCard(t.titleCard);
    setSkillId(t.skillId);
    setSource(t.source === "stock" && !hasStock ? "motion" : t.source);
    setArtStyle(t.artStyle ?? "");
    if (t.language) setLanguage(t.language);
    const th = allThemes.find((x) => x.id === t.themeId);
    if (th) pickTheme(th);
  }
  function pickTheme(t: VideoTheme & { id: string }) {
    setThemeId(t.id);
    setTheme(stripId(t) as VideoTheme);
  }

  const usesVideoModel = source === "ai-video" || source === "ai-image-video";
  const aiVisuals = usesVideoModel || source === "ai-image";
  const sceneCount = source === "library" ? Math.max(2, libraryIds.length) : Math.max(3, Math.min(usesVideoModel ? 6 : 12, Math.round(seconds / (usesVideoModel ? 6 : 5))));
  const model = videoModels.find((m) => m.ref === videoModel);
  const cost = useMemo(() => (usesVideoModel && model?.perSecond ? sceneCount * Math.min(8, Math.max(4, seconds / sceneCount)) * model.perSecond : null), [usesVideoModel, model, sceneCount, seconds]);
  const images = library.filter((m) => m.kind === "IMAGE");

  const payload = JSON.stringify({
    topic,
    script: ownScript ? script : undefined,
    cta: cta || undefined,
    language,
    templateId,
    format,
    seconds,
    source,
    videoModel: usesVideoModel ? videoModel : undefined,
    scriptModel,
    voice,
    theme,
    skillId,
    titleCard,
    libraryMediaIds: source === "library" ? libraryIds : undefined,
    artStyle: aiVisuals && artStyle.trim() ? artStyle.trim() : undefined,
    characterMediaId: aiVisuals && source !== "ai-video" && characterId ? characterId : undefined,
  });

  const sourceWarn =
    source === "stock" && !hasStock
      ? "Connect a free Pexels or Pixabay key under AI → Models & keys (scenes fall back to motion graphics)."
      : (source === "ai-image" || source === "ai-image-video") && !hasImage
        ? "Connect an OpenAI or Gemini key with an image model (scenes fall back to motion graphics)."
        : usesVideoModel && !videoModels.length
          ? "No video model available: set up AI Gateway, or connect Google (Veo), OpenAI (Sora) or fal.ai."
          : null;

  const groups = (list: { group: string }[]) => [...new Set(list.map((x) => x.group))];

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="payload" value={payload} />

      {/* 1. Template */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">1 · Template</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {[...TEMPLATES, ...myTemplates].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => pickTemplate(t)}
              className={`rounded-lg p-2.5 text-left ring-1 transition ${templateId === t.id ? "bg-indigo-50 ring-2 ring-indigo-600" : "ring-slate-200 hover:bg-slate-50"}`}
            >
              <div className="flex gap-2.5">
                <TemplatePreview theme={allThemes.find((th) => th.id === t.themeId) ?? THEMES[0]} language={t.language} className="w-14" />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-slate-900">
                    {t.emoji} {t.name}
                  </p>
                  <p className="mt-0.5 line-clamp-3 text-[11px] text-slate-500">{t.description}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {t.format} · {t.seconds}s · {VISUAL_SOURCES.find((v) => v.id === t.source)?.label}
                    {t.language ? ` · ${t.language}` : ""}
                    {myTemplates.some((m) => m.id === t.id) ? " · mine" : ""}
                  </p>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 2. Content */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">2 · What&apos;s it about?</h2>
        <textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={3} maxLength={3000} placeholder={template.placeholder} className={input} />
        <label className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-slate-700">
          <input type="checkbox" checked={ownScript} onChange={(e) => setOwnScript(e.target.checked)} className="rounded border-slate-300" />
          I have my own script
        </label>
        {ownScript && (
          <textarea
            value={script}
            onChange={(e) => setScript(e.target.value)}
            rows={6}
            maxLength={8000}
            placeholder="Paste your script. The AI splits it into scenes and keeps your wording."
            className={`${input} mt-2`}
          />
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div>
            <span className={label}>Call to action (optional)</span>
            <input value={cta} onChange={(e) => setCta(e.target.value)} maxLength={200} placeholder="Follow for part 2" className={input} />
          </div>
          <div>
            <span className={label}>Language</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)} className={input}>
              {LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Script model</span>
            <select value={scriptModel} onChange={(e) => setScriptModel(e.target.value)} className={input}>
              {groups(scriptModels).map((g) => (
                <optgroup key={g} label={g}>
                  {scriptModels
                    .filter((m) => m.group === g)
                    .map((m) => (
                      <option key={m.ref} value={m.ref}>
                        {m.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </div>
        </div>
        <div className="mt-3">
          <span className={label}>Skill (writing style)</span>
          <div className="flex flex-wrap gap-1.5">
            {allSkills.map((s) => (
              <button
                key={s.id}
                type="button"
                title={s.instructions}
                onClick={() => setSkillId(s.id)}
                className={`rounded-full px-2.5 py-1 text-[12px] ring-1 ${skillId === s.id ? "bg-indigo-600 text-white ring-indigo-600" : "text-slate-700 ring-slate-200 hover:bg-slate-50"}`}
              >
                {s.emoji} {s.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Visuals */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">3 · Visuals</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {VISUAL_SOURCES.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => setSource(v.id)}
              className={`rounded-lg p-2.5 text-left ring-1 ${source === v.id ? "bg-indigo-50 ring-2 ring-indigo-600" : "ring-slate-200 hover:bg-slate-50"}`}
            >
              <p className="text-[12px] font-semibold text-slate-900">
                {v.label} {v.free && <span className="ml-1 rounded bg-emerald-100 px-1 text-[10px] font-medium text-emerald-700">free</span>}
              </p>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{v.help}</p>
            </button>
          ))}
        </div>
        {sourceWarn && <p className="mt-2 text-[12px] text-amber-700">{sourceWarn}</p>}
        {usesVideoModel && videoModels.length > 0 && (
          <div className="mt-3 max-w-md">
            <span className={label}>Video model</span>
            <select value={videoModel} onChange={(e) => setVideoModel(e.target.value)} className={input}>
              {groups(videoModels).map((g) => (
                <optgroup key={g} label={g}>
                  {videoModels
                    .filter((m) => m.group === g)
                    .map((m) => (
                      <option key={m.ref} value={m.ref}>
                        {m.label}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              {sceneCount} scenes, one clip each{source === "ai-image-video" ? " (plus one image per scene)" : ""}.
              {cost !== null && ` Estimated cost ≈ $${cost.toFixed(2)} on AI Gateway credits.`}
            </p>
          </div>
        )}
        {aiVisuals && (
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <div>
              <span className={label}>Art style (added to every scene)</span>
              <textarea
                value={artStyle}
                onChange={(e) => setArtStyle(e.target.value)}
                rows={3}
                maxLength={600}
                placeholder="e.g. Painterly digital illustration, warm lamp light, faceless characters"
                className={input}
              />
              <p className="mt-1 text-[11px] text-slate-500">
                The AI also writes a fixed description of your characters and reuses it in every scene, so they look the same throughout.
              </p>
            </div>
            {source !== "ai-video" && (
              <div>
                <span className={label}>Character reference (optional)</span>
                {images.length === 0 ? (
                  <p className="text-[12px] text-slate-500">Upload a picture of your character to the media library to use it here. Without one, a character sheet is generated first.</p>
                ) : (
                  <div className="grid max-h-36 grid-cols-6 gap-1.5 overflow-y-auto">
                    {images.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        title="Use as the look for the characters in every scene"
                        onClick={() => setCharacterId((c) => (c === m.id ? "" : m.id))}
                        className={`aspect-square overflow-hidden rounded-md bg-slate-100 ring-2 ${characterId === m.id ? "ring-indigo-600" : "ring-transparent"}`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={m.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
                <p className="mt-1 text-[11px] text-slate-500">{characterId ? "Every scene matches this picture." : "None picked: a character sheet is generated from the script."}</p>
              </div>
            )}
          </div>
        )}
        {source === "library" && (
          <div className="mt-3">
            <p className="mb-1 text-[12px] text-slate-600">Pick up to 12, in order ({libraryIds.length} chosen):</p>
            {library.length === 0 ? (
              <p className="text-[12px] text-slate-500">Your media library is empty. Upload photos or videos in the composer first.</p>
            ) : (
              <div className="grid max-h-72 grid-cols-4 gap-1.5 overflow-y-auto sm:grid-cols-6 lg:grid-cols-8">
                {library.map((m) => {
                  const pos = libraryIds.indexOf(m.id);
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setLibraryIds((ids) => (pos >= 0 ? ids.filter((x) => x !== m.id) : ids.length < 12 ? [...ids, m.id] : ids))}
                      className={`relative aspect-square overflow-hidden rounded-md bg-slate-100 ring-2 ${pos >= 0 ? "ring-indigo-600" : "ring-transparent"}`}
                    >
                      {m.kind === "IMAGE" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                      ) : (
                        <video src={m.url} preload="metadata" muted className="h-full w-full object-cover" />
                      )}
                      {pos >= 0 && <span className="absolute top-1 left-1 grid h-5 w-5 place-items-center rounded-full bg-indigo-600 text-[10px] font-bold text-white">{pos + 1}</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div>
            <span className={label}>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)} className={input}>
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Length</span>
            <select value={seconds} onChange={(e) => setSeconds(+e.target.value)} className={input}>
              {LENGTHS.map((n) => (
                <option key={n} value={n}>
                  {n < 60 ? `${n} s` : `${n / 60} min`}
                </option>
              ))}
            </select>
          </div>
          <label className="mt-5 inline-flex items-center gap-1.5 text-[12px] text-slate-700">
            <input type="checkbox" checked={titleCard} onChange={(e) => setTitleCard(e.target.checked)} className="rounded border-slate-300" />
            Hook title card on the first scene
          </label>
        </div>
      </section>

      {/* 4. Theme */}
      <section className={card}>
        <div className="mb-2 flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900">4 · Theme &amp; effects</h2>
          <button type="button" onClick={() => setCustomize((c) => !c)} className="ml-auto rounded-md px-2 py-1 text-[12px] font-medium text-indigo-700 hover:bg-indigo-50">
            {customize ? "Hide options" : "Customize colours, effects, music…"}
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {allThemes.map((t) => (
            <ThemeSwatch key={t.id} theme={t} active={themeId === t.id} onClick={() => pickTheme(t)} />
          ))}
        </div>
        {customize && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            <ThemeEditor theme={theme} onChange={setTheme} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input value={themeName} onChange={(e) => setThemeName(e.target.value)} placeholder="Name this theme" className={`${input} max-w-56`} />
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  const fd = new FormData();
                  fd.set("kind", "theme");
                  fd.set("payload", JSON.stringify({ ...theme, name: themeName }));
                  saveAction(fd);
                }}
                className="rounded-md bg-slate-800 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save as my theme"}
              </button>
              {saved && <span className={`text-[12px] ${saved.ok ? "text-emerald-700" : "text-red-600"}`}>{saved.ok ? saved.message : saved.error}</span>}
            </div>
          </div>
        )}
      </section>

      {/* 5. Voice + generate */}
      <section className={card}>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">5 · Voiceover</h2>
        <div className="flex flex-wrap gap-3 text-[12px] text-slate-700">
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" checked={voice === "default"} onChange={() => setVoice("default")} disabled={!defaultVoice} />
            {defaultVoice ? `My voice model (${defaultVoice})` : "My voice model (none chosen in AI settings)"}
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" checked={voice === "espeak"} onChange={() => setVoice("espeak")} />
            Free robot voice
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" checked={voice === "none"} onChange={() => setVoice("none")} />
            No voiceover (music + text)
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            disabled={pending || topic.trim().length < 5 || (source === "library" && !libraryIds.length)}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
          >
            {pending ? "Starting…" : "🎬 Generate video"}
          </button>
          <p className="text-[12px] text-slate-500">
            {sceneCount} scenes · {format} · ~{seconds}s · {theme.name || "custom theme"}
          </p>
          {state && !state.ok && <p className="w-full text-[12px] text-red-600">{state.error}</p>}
        </div>
      </section>
    </form>
  );
}
