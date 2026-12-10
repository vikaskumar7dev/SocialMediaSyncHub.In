"use client";

import { useActionState, useState } from "react";
import { deletePreset, generateSkill, savePreset, templateFromReference, type PresetState } from "@/app/actions/video";
import { FORMATS, SKILLS, TEMPLATES, THEMES, VISUAL_SOURCES, type Format, type VideoTheme, type VisualSource } from "@/lib/video/catalog";
import { ThemeSwatch, card, input, label } from "./theme-editor";
import type { MyPreset } from "./wizard";
import type { MediaDTO } from "@/lib/media";
import { TemplatePreview } from "./template-preview";

function Msg({ s }: { s: PresetState }) {
  if (!s) return null;
  return <p className={`text-[12px] ${s.ok ? "text-emerald-700" : "text-red-600"}`}>{s.ok ? s.message : s.error}</p>;
}

function DeleteButton({ id }: { id: string }) {
  return (
    <form action={deletePreset}>
      <input type="hidden" name="id" value={id} />
      <button className="rounded px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50">Delete</button>
    </form>
  );
}

export type RefJob = { id: string; status: string; message: string | null; error: string | null; templateName?: string; model?: string; notes?: string[] };

/** Template from a reference video: pick a video you like, AI studies its look and saves a theme + template. */
function ReferenceTemplate({ videos, jobs }: { videos: MediaDTO[]; jobs: RefJob[] }) {
  const [state, action, pending] = useActionState(templateFromReference, undefined);
  const [mediaId, setMediaId] = useState(videos[0]?.id ?? "");
  const chosen = videos.find((v) => v.id === mediaId);
  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-slate-900">🧬 Make a template from a video you like</h2>
      <p className="mb-3 text-[12px] text-slate-500">
        Upload an animation or story reel you want to copy the style of (in the composer&apos;s media library), pick it here, and AI studies its frames,
        colours, cut pace, camera motion, captions and narration. It saves a matching theme and template (with an art-style prompt) you can use in Create video
        and Story series. Uses a Gemini, GPT-4o/5 or Claude key if connected; otherwise it works from the measurements.
      </p>
      {videos.length === 0 ? (
        <p className="text-[12px] text-slate-500">No videos in your library yet.</p>
      ) : (
        <form action={action} className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="space-y-2">
            <select name="mediaId" className={input} value={mediaId} onChange={(e) => setMediaId(e.target.value)}>
              {videos.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.originalName}
                  {v.duration ? ` · ${Math.round(v.duration)}s` : ""}
                </option>
              ))}
            </select>
            <input name="name" className={input} placeholder="Template name (optional)" maxLength={60} />
            <textarea
              name="notes"
              className={input}
              rows={2}
              maxLength={400}
              placeholder="Anything to focus on, e.g. 'copy the painted look and the yellow word captions, not the music'"
            />
            <button disabled={pending || !mediaId} className="rounded-md bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">
              {pending ? "Starting…" : "Create template from this video"}
            </button>
            <Msg s={state} />
          </div>
          {chosen && <video src={chosen.url} controls muted preload="metadata" className="max-h-64 w-full rounded-lg bg-black" />}
        </form>
      )}
      {jobs.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-[12px]">
          {jobs.map((j) => (
            <li key={j.id} className={j.status === "FAILED" ? "text-red-600" : "text-slate-600"}>
              {j.status === "FAILED"
                ? `Failed: ${j.error}`
                : j.status === "DONE"
                  ? `✓ ${j.message}${j.model ? ` (analysed with ${j.model})` : ""}`
                  : `${j.message ?? "Queued"}…`}
              {(j.notes ?? []).map((n, k) => (
                <span key={k} className="block text-[11px] text-amber-700">
                  {n}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function PresetsManager({ presets, videos = [], refJobs = [] }: { presets: MyPreset[]; videos?: MediaDTO[]; refJobs?: RefJob[] }) {
  const mySkills = presets.filter((p) => p.kind === "skill");
  const myTemplates = presets.filter((p) => p.kind === "template");
  const myThemes = presets.filter((p) => p.kind === "theme");

  const [aiSkill, aiSkillAction, aiPending] = useActionState(generateSkill, undefined);
  const [skillSaved, saveSkill, skillPending] = useActionState(savePreset, undefined);
  const [tplSaved, saveTpl, tplPending] = useActionState(savePreset, undefined);
  const [skill, setSkill] = useState({ name: "", emoji: "🧠", instructions: "" });
  const [tpl, setTpl] = useState({
    name: "",
    emoji: "🎞️",
    description: "",
    structure: "",
    format: "9:16" as Format,
    seconds: 30,
    source: "motion" as VisualSource,
    themeId: THEMES[0].id,
    skillId: SKILLS[0].id,
    placeholder: "",
    titleCard: false,
  });
  const allThemes = [...THEMES, ...myThemes.map((t) => ({ ...(t.data as unknown as VideoTheme), id: t.id, name: t.name }))];
  const allSkills = [...SKILLS, ...mySkills.map((s) => ({ id: s.id, name: s.name, emoji: String(s.data.emoji ?? "🧠") }))];

  return (
    <div className="space-y-4">
      <ReferenceTemplate videos={videos} jobs={refJobs} />
      {/* Skills */}
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">Skills (writing styles)</h2>
        <p className="mb-3 text-[12px] text-slate-500">
          A skill tells the AI how to write the script: hooks, tone, vocabulary, pacing. {SKILLS.length} come built in; describe a new one and AI writes it for
          free.
        </p>
        <form action={aiSkillAction} className="flex flex-wrap gap-2">
          <input name="brief" placeholder="e.g. Punjabi food vlogger, loud and funny, lots of desi slang" className={`${input} min-w-64 flex-1`} />
          <button disabled={aiPending} className="rounded-md bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50">
            {aiPending ? "Writing…" : "✨ Generate skill with AI"}
          </button>
        </form>
        <div className="mt-1">
          <Msg s={aiSkill} />
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer text-[12px] font-medium text-slate-700">Or write one yourself</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-[4rem_1fr]">
            <input value={skill.emoji} onChange={(e) => setSkill({ ...skill, emoji: e.target.value.slice(0, 4) })} className={input} aria-label="Emoji" />
            <input value={skill.name} onChange={(e) => setSkill({ ...skill, name: e.target.value })} placeholder="Skill name" className={input} />
            <textarea
              value={skill.instructions}
              onChange={(e) => setSkill({ ...skill, instructions: e.target.value })}
              rows={3}
              placeholder="How should the AI write? Hooks, tone, words to use or avoid, call to action…"
              className={`${input} sm:col-span-2`}
            />
          </div>
          <button
            type="button"
            disabled={skillPending}
            onClick={() => {
              const fd = new FormData();
              fd.set("kind", "skill");
              fd.set("payload", JSON.stringify(skill));
              saveSkill(fd);
            }}
            className="mt-2 rounded-md bg-slate-800 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
          >
            Save skill
          </button>
          <Msg s={skillSaved} />
        </details>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {SKILLS.map((s) => (
            <li key={s.id} className="rounded-lg p-2 text-[12px] ring-1 ring-slate-100">
              <p className="font-semibold text-slate-800">
                {s.emoji} {s.name} <span className="font-normal text-slate-400">· built-in</span>
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">{s.instructions}</p>
            </li>
          ))}
          {mySkills.map((s) => (
            <li key={s.id} className="rounded-lg bg-indigo-50/50 p-2 text-[12px] ring-1 ring-indigo-100">
              <div className="flex items-center gap-2">
                <p className="font-semibold text-slate-800">
                  {String(s.data.emoji ?? "🧠")} {s.name}
                </p>
                <span className="ml-auto">
                  <DeleteButton id={s.id} />
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-600">{String(s.data.instructions ?? "")}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Templates */}
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">Templates</h2>
        <p className="mb-3 text-[12px] text-slate-500">A template is a reusable video recipe: structure, format, length, visuals, theme and skill.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="grid grid-cols-[4rem_1fr] gap-2 sm:col-span-2">
            <input value={tpl.emoji} onChange={(e) => setTpl({ ...tpl, emoji: e.target.value.slice(0, 4) })} className={input} aria-label="Emoji" />
            <input
              value={tpl.name}
              onChange={(e) => setTpl({ ...tpl, name: e.target.value })}
              placeholder="Template name (e.g. Weekly menu reel)"
              className={input}
            />
          </div>
          <input
            value={tpl.description}
            onChange={(e) => setTpl({ ...tpl, description: e.target.value })}
            placeholder="Short description"
            className={`${input} sm:col-span-2`}
          />
          <textarea
            value={tpl.structure}
            onChange={(e) => setTpl({ ...tpl, structure: e.target.value })}
            rows={3}
            placeholder="Scene-by-scene structure, e.g. Scene 1: hook. Then one dish per scene with the price (layout stat). Last scene: order link."
            className={`${input} sm:col-span-2`}
          />
          <input
            value={tpl.placeholder}
            onChange={(e) => setTpl({ ...tpl, placeholder: e.target.value })}
            placeholder="Example topic shown in the box"
            className={`${input} sm:col-span-2`}
          />
          <div>
            <span className={label}>Format</span>
            <select value={tpl.format} onChange={(e) => setTpl({ ...tpl, format: e.target.value as Format })} className={input}>
              {FORMATS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Length (s)</span>
            <input type="number" min={10} max={180} value={tpl.seconds} onChange={(e) => setTpl({ ...tpl, seconds: +e.target.value })} className={input} />
          </div>
          <div>
            <span className={label}>Visuals</span>
            <select value={tpl.source} onChange={(e) => setTpl({ ...tpl, source: e.target.value as VisualSource })} className={input}>
              {VISUAL_SOURCES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Theme</span>
            <select value={tpl.themeId} onChange={(e) => setTpl({ ...tpl, themeId: e.target.value })} className={input}>
              {allThemes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Skill</span>
            <select value={tpl.skillId} onChange={(e) => setTpl({ ...tpl, skillId: e.target.value })} className={input}>
              {allSkills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.emoji} {s.name}
                </option>
              ))}
            </select>
          </div>
          <label className="mt-5 inline-flex items-center gap-1.5 text-[12px] text-slate-700">
            <input
              type="checkbox"
              checked={tpl.titleCard}
              onChange={(e) => setTpl({ ...tpl, titleCard: e.target.checked })}
              className="rounded border-slate-300"
            />
            Hook title card
          </label>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            disabled={tplPending}
            onClick={() => {
              const fd = new FormData();
              fd.set("kind", "template");
              fd.set("payload", JSON.stringify(tpl));
              saveTpl(fd);
            }}
            className="rounded-md bg-slate-800 px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50"
          >
            {tplPending ? "Saving…" : "Save template"}
          </button>
          <Msg s={tplSaved} />
        </div>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {myTemplates.map((t) => (
            <li key={t.id} className="flex items-start gap-2 rounded-lg bg-indigo-50/50 p-2 text-[12px] ring-1 ring-indigo-100">
              <TemplatePreview
                theme={allThemes.find((th) => th.id === t.data.themeId) ?? THEMES[0]}
                language={String(t.data.language ?? "")}
                className="w-12"
              />
              <div className="min-w-0 flex-1">
                {typeof t.data.artStyle === "string" && <p className="line-clamp-2 text-[10px] italic text-slate-500">{t.data.artStyle}</p>}
                <p className="font-semibold text-slate-800">
                  {String(t.data.emoji ?? "🎞️")} {t.name}
                </p>
                <p className="line-clamp-2 text-[11px] text-slate-600">{String(t.data.structure ?? "")}</p>
              </div>
              <DeleteButton id={t.id} />
            </li>
          ))}
          {TEMPLATES.map((t) => (
            <li key={t.id} className="rounded-lg p-2 text-[12px] ring-1 ring-slate-100">
              <p className="font-semibold text-slate-800">
                {t.emoji} {t.name} <span className="font-normal text-slate-400">· built-in</span>
              </p>
              <p className="line-clamp-2 text-[11px] text-slate-500">{t.structure}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* Themes */}
      <section className={card}>
        <h2 className="text-sm font-semibold text-slate-900">Themes</h2>
        <p className="mb-3 text-[12px] text-slate-500">Create a theme in Create video → 4 · Theme → Customize → “Save as my theme”.</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {myThemes.map((t) => (
            <div key={t.id} className="space-y-1">
              <ThemeSwatch theme={{ ...(t.data as unknown as VideoTheme), name: t.name }} />
              <DeleteButton id={t.id} />
            </div>
          ))}
          {THEMES.map((t) => (
            <ThemeSwatch key={t.id} theme={t} />
          ))}
        </div>
      </section>
    </div>
  );
}
