"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveAutomation } from "@/app/actions/automation";
import { TEMPLATES as VIDEO_TEMPLATES, THEMES as VIDEO_THEMES } from "@/lib/video/catalog";
import { PlatformIcon } from "@/components/social";
import {
  BASE_VARS,
  CONNECTOR_TYPES,
  DAYS,
  EVENTS,
  MIN_INTERVAL_MINUTES,
  STEP_TYPES,
  describeTrigger,
  type Schedule,
  type Step,
  type StepType,
  type Trigger,
} from "@/lib/automation/types";

type Platform = "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
export type BuilderAccount = { id: string; name: string; username: string | null; platform: Platform };
export type BuilderConnector = { id: string; name: string; type: string };
export type BuilderValue = { id?: string; name: string; enabled: boolean; trigger: Trigger; steps: Step[] };

const TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];
const TONES = ["", "friendly", "professional", "witty", "persuasive", "urgent", "inspirational"];

const newId = () => Math.random().toString(36).slice(2, 10);

function defaultConfig(type: StepType): Step["config"] {
  switch (type) {
    case "ai.generate":
      return { prompt: "", tone: "friendly" };
    case "rss.fetch":
      return { url: "" };
    case "filter":
      return { value: "", op: "not_empty", compare: "" };
    case "post.create":
      return { accountIds: [], message: "{{ai.text}}", link: "", imageUrl: "", mode: "now", delayMinutes: 60 };
    case "connector.send":
      return { connectorId: "", message: "" };
    case "delay":
      return { minutes: 60 };
    case "clips.create":
      return { url: "{{rss.link}}", count: 3, aspect: "9:16", maxSeconds: 60 };
    case "image.generate":
      return { prompt: "", aspect: "4:5" };
    case "reel.create":
      return { topic: "", seconds: 30 };
    case "video.create":
      return { topic: "", templateId: "viral-reel", themeId: "bold-creator", source: "motion", seconds: 30, voice: "default" };
    case "http.request":
      return { method: "GET", url: "", body: "" };
    case "list.pick":
      return { items: "", mode: "rotate" };
  }
}

const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";
const label = "mb-1 block text-[12px] font-medium text-slate-600";

export function AutomationBuilder({
  initial,
  accounts,
  connectors,
  hookUrl,
}: {
  initial: BuilderValue;
  accounts: BuilderAccount[];
  connectors: BuilderConnector[];
  hookUrl?: string | null;
}) {
  const router = useRouter();
  const [v, setV] = useState<BuilderValue>({ ...initial, steps: initial.steps.map((s) => ({ ...s, id: s.id || newId() }) as Step) });
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [adding, setAdding] = useState(false);
  // Last focused text field, so variable chips can be inserted at the cursor.
  const focus = useRef<{ step: number; key: string; el: HTMLInputElement | HTMLTextAreaElement } | null>(null);

  const setTrigger = (t: Trigger) => setV((x) => ({ ...x, trigger: t }));
  const setStep = (i: number, config: Partial<Step["config"]>) =>
    setV((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? ({ ...s, config: { ...s.config, ...config } } as Step) : s)) }));
  const move = (i: number, d: -1 | 1) =>
    setV((x) => {
      const steps = [...x.steps];
      const j = i + d;
      if (j < 0 || j >= steps.length) return x;
      [steps[i], steps[j]] = [steps[j], steps[i]];
      return { ...x, steps };
    });

  function addStep(type: StepType) {
    setV((x) => ({ ...x, steps: [...x.steps, { id: newId(), type, config: defaultConfig(type) } as Step] }));
    setAdding(false);
  }

  function insertVar(name: string) {
    const f = focus.current;
    if (!f) return;
    const el = f.el;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const token = `{{${name}}}`;
    setStep(f.step, { [f.key]: el.value.slice(0, start) + token + el.value.slice(end) } as Partial<Step["config"]>);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  // Variables available to step i: base + trigger + outputs of earlier steps.
  const varsFor = (i: number) => {
    const vars = [...BASE_VARS];
    if (v.trigger.type === "event") vars.push(...(EVENTS.find((e) => e.key === (v.trigger as { event: string }).event)?.vars ?? []));
    for (const s of v.steps.slice(0, i)) vars.push(...(STEP_TYPES.find((t) => t.type === s.type)?.outputs ?? []));
    return [...new Set(vars)];
  };

  function save() {
    setError(null);
    startSave(async () => {
      const r = await saveAutomation(JSON.stringify(v));
      if (!r.ok) return setError(r.error);
      router.push(`/dashboard/automations/${r.id}?saved=1`);
      router.refresh();
    });
  }

  const summary = useMemo(() => describeTrigger(v.trigger), [v.trigger]);
  const textField = (i: number, key: string, value: string, opts: { rows?: number; placeholder?: string } = {}) => {
    const common = {
      value,
      placeholder: opts.placeholder,
      onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => (focus.current = { step: i, key, el: e.currentTarget }),
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setStep(i, { [key]: e.target.value } as Partial<Step["config"]>),
      className: input,
    };
    return opts.rows ? <textarea rows={opts.rows} {...common} /> : <input {...common} />;
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-3">
        {/* Name + enabled */}
        <div className="flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <div className="min-w-0 flex-1">
            <label className={label} htmlFor="a-name">
              Automation name
            </label>
            <input
              id="a-name"
              value={v.name}
              maxLength={120}
              onChange={(e) => setV({ ...v, name: e.target.value })}
              className={input}
              placeholder="e.g. Share new blog posts"
            />
          </div>
          <label className="flex items-center gap-2 pb-1.5 text-[13px] font-medium text-slate-700">
            <input type="checkbox" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} className="h-4 w-4 accent-indigo-600" />
            Enabled
          </label>
        </div>

        {/* Trigger */}
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <span className="grid h-6 w-6 place-items-center rounded-md bg-amber-100 text-[13px]">⚡</span> When
            <span className="ml-auto text-xs font-normal text-slate-500">{summary}</span>
          </h2>
          <div className="mt-3 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-[12px]">
            {(
              [
                ["schedule", "On a schedule"],
                ["event", "On an event"],
                ["webhook", "Webhook"],
                ["manual", "Manual only"],
              ] as const
            ).map(([type, text]) => (
              <button
                key={type}
                type="button"
                onClick={() =>
                  setTrigger(
                    type === "schedule"
                      ? { type, schedule: { kind: "daily", time: "09:00" }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata" }
                      : type === "event"
                        ? { type, event: "post.published" }
                        : { type },
                  )
                }
                className={`rounded-md px-2.5 py-1 font-medium ${v.trigger.type === type ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
              >
                {text}
              </button>
            ))}
          </div>

          {v.trigger.type === "schedule" && <ScheduleEditor trigger={v.trigger} onChange={setTrigger} />}
          {v.trigger.type === "event" && (
            <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
              {EVENTS.map((e) => (
                <label
                  key={e.key}
                  className="flex items-center gap-2 rounded-lg p-2 text-[13px] ring-1 ring-slate-200 has-[:checked]:bg-indigo-50 has-[:checked]:ring-indigo-300"
                >
                  <input
                    type="radio"
                    name="event"
                    checked={(v.trigger as { event: string }).event === e.key}
                    onChange={() => setTrigger({ type: "event", event: e.key })}
                    className="accent-indigo-600"
                  />
                  {e.label}
                </label>
              ))}
            </div>
          )}
          {v.trigger.type === "webhook" && (
            <div className="mt-3 space-y-1 text-[12px] text-slate-600">
              {hookUrl ? (
                <p>
                  Call <code className="rounded bg-slate-100 px-1 break-all">{hookUrl}</code> (POST JSON like{" "}
                  <code className="rounded bg-slate-100 px-1">{'{"text":"…"}'}</code> or GET <code className="rounded bg-slate-100 px-1">?text=…</code>). Use{" "}
                  <code className="rounded bg-slate-100 px-1">{"{{trigger.text}}"}</code> or any field as{" "}
                  <code className="rounded bg-slate-100 px-1">{"{{trigger.<field>}}"}</code>.
                </p>
              ) : (
                <p>Save the automation to get its secret webhook URL. Zapier, Make, n8n, IFTTT, forms or your own code can call it.</p>
              )}
            </div>
          )}
          {v.trigger.type === "manual" && <p className="mt-3 text-[12px] text-slate-600">Runs only when you click “Run now”.</p>}
        </section>

        {/* Steps */}
        <ol className="space-y-3">
          {v.steps.map((step, i) => {
            const meta = STEP_TYPES.find((t) => t.type === step.type)!;
            return (
              <li key={step.id} className="relative rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="mb-3 flex items-center gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-md bg-indigo-100 text-[11px] font-semibold text-indigo-700">{i + 1}</span>
                  <h3 className="text-sm font-semibold text-slate-900">{meta.label}</h3>
                  <span className="hidden text-[11px] text-slate-400 sm:inline">{meta.description}</span>
                  <span className="ml-auto flex gap-0.5">
                    <button
                      type="button"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      className="rounded px-1.5 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                      aria-label="Move up"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(i, 1)}
                      disabled={i === v.steps.length - 1}
                      className="rounded px-1.5 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                      aria-label="Move down"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => setV({ ...v, steps: v.steps.filter((_, j) => j !== i) })}
                      className="rounded px-1.5 text-xs text-red-600 hover:bg-red-50"
                      aria-label="Remove step"
                    >
                      ✕
                    </button>
                  </span>
                </div>

                {step.type === "ai.generate" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
                    <div>
                      <span className={label}>Instructions for the AI</span>
                      {textField(i, "prompt", step.config.prompt, { rows: 4, placeholder: "Write a short post about {{rss.title}}…" })}
                    </div>
                    <div>
                      <span className={label}>Tone</span>
                      <select value={step.config.tone ?? ""} onChange={(e) => setStep(i, { tone: e.target.value })} className={`${input} capitalize`}>
                        {TONES.map((t) => (
                          <option key={t} value={t}>
                            {t || "Any"}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {step.type === "rss.fetch" && (
                  <div>
                    <span className={label}>Feed URL (RSS or Atom)</span>
                    {textField(i, "url", step.config.url, { placeholder: "https://yourblog.com/feed" })}
                    <p className="mt-1 text-[11px] text-slate-500">Each run takes the newest item not used before. The first run only uses the latest item.</p>
                  </div>
                )}

                {step.type === "filter" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_10rem_1fr]">
                    <div>
                      <span className={label}>Value</span>
                      {textField(i, "value", step.config.value, { placeholder: "{{post.platform}}" })}
                    </div>
                    <div>
                      <span className={label}>Condition</span>
                      <select value={step.config.op} onChange={(e) => setStep(i, { op: e.target.value as "not_empty" })} className={input}>
                        <option value="not_empty">is not empty</option>
                        <option value="empty">is empty</option>
                        <option value="contains">contains</option>
                        <option value="not_contains">does not contain</option>
                      </select>
                    </div>
                    {(step.config.op === "contains" || step.config.op === "not_contains") && (
                      <div>
                        <span className={label}>Text</span>
                        {textField(i, "compare", step.config.compare ?? "", { placeholder: "Instagram" })}
                      </div>
                    )}
                  </div>
                )}

                {step.type === "post.create" && (
                  <div className="space-y-2">
                    <div>
                      <span className={label}>Accounts</span>
                      {accounts.length === 0 ? (
                        <p className="text-[12px] text-amber-700">
                          No accounts connected.{" "}
                          <Link href="/dashboard/social/connections" className="underline">
                            Connect one
                          </Link>
                          .
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {accounts.map((a) => {
                            const on = step.config.accountIds.includes(a.id);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={() =>
                                  setStep(i, { accountIds: on ? step.config.accountIds.filter((x) => x !== a.id) : [...step.config.accountIds, a.id] })
                                }
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] ring-1 ${on ? "bg-indigo-50 font-medium text-indigo-700 ring-indigo-300" : "text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
                              >
                                <PlatformIcon platform={a.platform} className="h-3.5 w-3.5" />
                                {a.platform !== "FACEBOOK" && a.platform !== "LINKEDIN" && a.username ? `@${a.username}` : a.name}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div>
                      <span className={label}>Post text</span>
                      {textField(i, "message", step.config.message, { rows: 3 })}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <span className={label}>Link (optional)</span>
                        {textField(i, "link", step.config.link ?? "", { placeholder: "{{rss.link}}" })}
                      </div>
                      <div>
                        <span className={label}>Image URL (optional, https)</span>
                        {textField(i, "imageUrl", step.config.imageUrl ?? "", { placeholder: "{{rss.image}}" })}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      {(
                        [
                          ["now", "Publish now"],
                          ["schedule", "Schedule after"],
                          ["draft", "Save as draft"],
                        ] as const
                      ).map(([m, t]) => (
                        <label key={m} className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name={`mode-${step.id}`}
                            checked={step.config.mode === m}
                            onChange={() => setStep(i, { mode: m })}
                            className="accent-indigo-600"
                          />
                          {t}
                        </label>
                      ))}
                      {step.config.mode === "schedule" && (
                        <DurationInput minutes={step.config.delayMinutes ?? 60} onChange={(m) => setStep(i, { delayMinutes: m })} />
                      )}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                      <div>
                        <span className={label}>Media from earlier steps (optional)</span>
                        {textField(i, "media", step.config.media ?? "", { placeholder: "{{clip.mediaId}} or {{image.mediaId}} or {{reel.mediaId}}" })}
                      </div>
                      <label className="flex items-center gap-1.5 pb-1.5 text-[12px] text-slate-700">
                        <input
                          type="checkbox"
                          checked={!!step.config.asReel}
                          onChange={(e) => setStep(i, { asReel: e.target.checked })}
                          className="accent-indigo-600"
                        />
                        Post a video as a Reel
                      </label>
                    </div>
                  </div>
                )}

                {step.type === "clips.create" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_7rem_8rem_8rem]">
                    <div>
                      <span className={label}>Video link</span>
                      {textField(i, "url", step.config.url, { placeholder: "{{rss.link}} or {{trigger.url}}" })}
                    </div>
                    <div>
                      <span className={label}>Clips</span>
                      <select value={step.config.count} onChange={(e) => setStep(i, { count: +e.target.value })} className={input}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={label}>Max length</span>
                      <select value={step.config.maxSeconds} onChange={(e) => setStep(i, { maxSeconds: +e.target.value })} className={input}>
                        {[30, 60, 90].map((n) => (
                          <option key={n} value={n}>
                            {n} s
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={label}>Format</span>
                      <select value={step.config.aspect} onChange={(e) => setStep(i, { aspect: e.target.value as "9:16" })} className={input}>
                        <option value="9:16">9:16</option>
                        <option value="1:1">1:1</option>
                        <option value="16:9">16:9</option>
                        <option value="original">Original</option>
                      </select>
                    </div>
                    <p className="text-[11px] text-slate-500 sm:col-span-4">
                      Tip: an RSS step with a YouTube channel feed (youtube.com/feeds/videos.xml?channel_id=…) gives {"{{rss.link}}"} for each new video.
                    </p>
                  </div>
                )}

                {step.type === "image.generate" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
                    <div>
                      <span className={label}>Describe the image</span>
                      {textField(i, "prompt", step.config.prompt, { rows: 3, placeholder: "A bright flat-lay photo of {{pick.item}} on a marble table" })}
                    </div>
                    <div>
                      <span className={label}>Shape</span>
                      <select value={step.config.aspect} onChange={(e) => setStep(i, { aspect: e.target.value as "1:1" })} className={input}>
                        <option value="1:1">1:1</option>
                        <option value="4:5">4:5</option>
                        <option value="9:16">9:16</option>
                        <option value="16:9">16:9</option>
                      </select>
                    </div>
                  </div>
                )}

                {step.type === "reel.create" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
                    <div>
                      <span className={label}>What&apos;s the reel about?</span>
                      {textField(i, "topic", step.config.topic, { rows: 2, placeholder: "3 quick tips about {{pick.item}}" })}
                    </div>
                    <div>
                      <span className={label}>Length</span>
                      <select value={step.config.seconds} onChange={(e) => setStep(i, { seconds: +e.target.value })} className={input}>
                        {[15, 30, 45, 60].map((n) => (
                          <option key={n} value={n}>
                            {n} s
                          </option>
                        ))}
                      </select>
                    </div>
                    <p className="text-[11px] text-slate-500 sm:col-span-2">
                      Uses your image and voice models from AI → Models &amp; keys. Takes a few minutes; the automation waits.
                    </p>
                  </div>
                )}

                {step.type === "video.create" && (
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="sm:col-span-4">
                      <span className={label}>What&apos;s the video about?</span>
                      {textField(i, "topic", step.config.topic, { rows: 2, placeholder: "Top 5 tips about {{pick.item}}" })}
                    </div>
                    <div>
                      <span className={label}>Template</span>
                      <select value={step.config.templateId} onChange={(e) => setStep(i, { templateId: e.target.value })} className={input}>
                        {VIDEO_TEMPLATES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.emoji} {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={label}>Theme</span>
                      <select value={step.config.themeId} onChange={(e) => setStep(i, { themeId: e.target.value })} className={input}>
                        {VIDEO_THEMES.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <span className={label}>Visuals</span>
                      <select value={step.config.source} onChange={(e) => setStep(i, { source: e.target.value as "motion" })} className={input}>
                        <option value="motion">Motion graphics (free)</option>
                        <option value="stock">Stock footage (Pexels/Pixabay)</option>
                        <option value="ai-image">AI images</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className={label}>Length</span>
                        <select value={step.config.seconds} onChange={(e) => setStep(i, { seconds: +e.target.value })} className={input}>
                          {[15, 30, 45, 60, 90].map((n) => (
                            <option key={n} value={n}>
                              {n}s
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <span className={label}>Voice</span>
                        <select value={step.config.voice} onChange={(e) => setStep(i, { voice: e.target.value as "default" })} className={input}>
                          <option value="default">My voice</option>
                          <option value="espeak">Free</option>
                          <option value="none">None</option>
                        </select>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500 sm:col-span-4">
                      Uses Video Studio. Your own templates and themes from the Studio work too (pick them there and save as a template). Takes a few minutes; the automation waits.
                    </p>
                  </div>
                )}

                {step.type === "http.request" && (
                  <div className="space-y-2">
                    <div className="grid gap-2 sm:grid-cols-[7rem_1fr]">
                      <div>
                        <span className={label}>Method</span>
                        <select value={step.config.method} onChange={(e) => setStep(i, { method: e.target.value as "GET" })} className={input}>
                          <option>GET</option>
                          <option>POST</option>
                        </select>
                      </div>
                      <div>
                        <span className={label}>URL (https)</span>
                        {textField(i, "url", step.config.url, { placeholder: "https://api.example.com/today?topic={{pick.item}}" })}
                      </div>
                    </div>
                    {step.config.method === "POST" && (
                      <div>
                        <span className={label}>JSON body</span>
                        {textField(i, "body", step.config.body ?? "", { rows: 3, placeholder: '{"text": "{{ai.text}}"}' })}
                      </div>
                    )}
                    <p className="text-[11px] text-slate-500">
                      Use the answer in later steps: {"{{http.json.fieldName}}"}, {"{{http.text}}"}, {"{{http.status}}"}.
                    </p>
                  </div>
                )}

                {step.type === "list.pick" && (
                  <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
                    <div>
                      <span className={label}>One item per line</span>
                      {textField(i, "items", step.config.items, { rows: 5, placeholder: "Chocolate truffle cake\nMango cheesecake\nRed velvet cupcakes" })}
                    </div>
                    <div>
                      <span className={label}>Order</span>
                      <select value={step.config.mode} onChange={(e) => setStep(i, { mode: e.target.value as "rotate" })} className={input}>
                        <option value="rotate">Next in order</option>
                        <option value="random">Random</option>
                      </select>
                    </div>
                  </div>
                )}

                {step.type === "connector.send" && (
                  <div className="space-y-2">
                    <div>
                      <span className={label}>Connector</span>
                      {connectors.length === 0 ? (
                        <p className="text-[12px] text-amber-700">
                          No connectors yet.{" "}
                          <Link href="/dashboard/automations/connectors" className="underline">
                            Add Slack, Discord, Telegram, Google Chat or a webhook
                          </Link>{" "}
                          (free), then come back.
                        </p>
                      ) : (
                        <select value={step.config.connectorId} onChange={(e) => setStep(i, { connectorId: e.target.value })} className={input}>
                          <option value="">Choose…</option>
                          {connectors.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({CONNECTOR_TYPES.find((t) => t.type === c.type)?.label ?? c.type})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                    <div>
                      <span className={label}>Message</span>
                      {textField(i, "message", step.config.message, { rows: 3 })}
                    </div>
                  </div>
                )}

                {step.type === "delay" && (
                  <div className="flex items-center gap-2 text-[13px]">
                    Wait <DurationInput minutes={step.config.minutes} onChange={(m) => setStep(i, { minutes: m })} /> before the next step.
                  </div>
                )}

                {/* Variables */}
                {step.type !== "delay" && (
                  <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-2">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Insert</span>
                    {varsFor(i).map((name) => (
                      <button
                        key={name}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => insertVar(name)}
                        className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-600 hover:bg-indigo-100 hover:text-indigo-700"
                        title="Click to insert at the cursor"
                      >
                        {`{{${name}}}`}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        <div className="relative">
          <button
            type="button"
            onClick={() => setAdding((a) => !a)}
            className="w-full rounded-xl border-2 border-dashed border-slate-300 py-2.5 text-[13px] font-medium text-slate-600 hover:border-indigo-400 hover:text-indigo-700"
          >
            + Add step
          </button>
          {adding && (
            <div className="mt-2 grid gap-1.5 rounded-xl bg-white p-2 shadow-lg ring-1 ring-slate-200 sm:grid-cols-2">
              {STEP_TYPES.map((t) => (
                <button key={t.type} type="button" onClick={() => addStep(t.type)} className="rounded-lg p-2 text-left hover:bg-indigo-50">
                  <span className="block text-[13px] font-medium text-slate-800">{t.label}</span>
                  <span className="block text-[11px] text-slate-500">{t.description}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Sidebar */}
      <aside className="space-y-3 xl:sticky xl:top-16 xl:self-start">
        <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
          >
            {saving ? "Saving…" : v.id ? "Save changes" : "Create automation"}
          </button>
          {error && <p className="mt-2 text-[12px] text-red-600">{error}</p>}
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            Runs as a durable workflow: each step is logged, “Wait” steps survive restarts, and a step that already succeeded is never repeated.
          </p>
        </div>
        <div className="rounded-xl bg-white p-4 text-[12px] text-slate-600 shadow-sm ring-1 ring-slate-200">
          <p className="font-semibold text-slate-800">Tips</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            <li>Click a field, then a {"{{variable}}"} chip to insert data from the trigger or earlier steps.</li>
            <li>
              Schedules run at most every {MIN_INTERVAL_MINUTES} minutes. On Vercel they’re checked by the cron job, so they can start a few minutes late.
            </li>
            <li>Use “Continue only if…” to stop a run early, e.g. only alert for Instagram.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}

function ScheduleEditor({ trigger, onChange }: { trigger: Extract<Trigger, { type: "schedule" }>; onChange: (t: Trigger) => void }) {
  const s = trigger.schedule;
  const set = (schedule: Schedule) => onChange({ ...trigger, schedule });
  const tzs = TIMEZONES.includes(trigger.timezone) ? TIMEZONES : [trigger.timezone, ...TIMEZONES];
  return (
    <div className="mt-3 flex flex-wrap items-end gap-2 text-[13px]">
      <div>
        <span className={label}>Repeat</span>
        <select
          value={s.kind}
          onChange={(e) =>
            set(
              e.target.value === "interval"
                ? { kind: "interval", every: 1, unit: "hours" }
                : e.target.value === "weekly"
                  ? { kind: "weekly", days: [1], time: "time" in s ? s.time : "09:00" }
                  : { kind: "daily", time: "time" in s ? s.time : "09:00" },
            )
          }
          className={input}
        >
          <option value="interval">Every N minutes/hours</option>
          <option value="daily">Every day at</option>
          <option value="weekly">On weekdays at</option>
        </select>
      </div>
      {s.kind === "interval" ? (
        <>
          <div className="w-20">
            <span className={label}>Every</span>
            <input type="number" min={1} value={s.every} onChange={(e) => set({ ...s, every: Math.max(1, +e.target.value || 1) })} className={input} />
          </div>
          <div>
            <span className={label}>&nbsp;</span>
            <select value={s.unit} onChange={(e) => set({ ...s, unit: e.target.value as "hours" })} className={input}>
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
            </select>
          </div>
        </>
      ) : (
        <>
          {s.kind === "weekly" && (
            <div>
              <span className={label}>Days</span>
              <div className="flex gap-0.5">
                {DAYS.map((d, i) => {
                  const on = s.days.includes(i);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => set({ ...s, days: on ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}
                      className={`rounded-md px-1.5 py-1.5 text-[11px] font-medium ring-1 ${on ? "bg-indigo-600 text-white ring-indigo-600" : "text-slate-600 ring-slate-300 hover:bg-slate-50"}`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div>
            <span className={label}>Time</span>
            <input type="time" value={s.time} onChange={(e) => set({ ...s, time: e.target.value || "09:00" })} className={input} />
          </div>
          <div>
            <span className={label}>Time zone</span>
            <select value={trigger.timezone} onChange={(e) => onChange({ ...trigger, timezone: e.target.value })} className={input}>
              {tzs.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </div>
  );
}

function DurationInput({ minutes, onChange }: { minutes: number; onChange: (m: number) => void }) {
  const unit = minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        min={1}
        value={minutes / unit}
        onChange={(e) => onChange(Math.max(1, Math.round((+e.target.value || 1) * unit)))}
        className={`${input} w-20`}
      />
      <select value={unit} onChange={(e) => onChange(Math.max(1, Math.round((minutes / unit) * +e.target.value)))} className={`${input} w-auto`}>
        <option value={1}>minutes</option>
        <option value={60}>hours</option>
        <option value={1440}>days</option>
      </select>
    </span>
  );
}
