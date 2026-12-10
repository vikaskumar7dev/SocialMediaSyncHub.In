"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addAiKey, refreshAiModels, saveAiPreferences } from "@/app/actions/ai";
import {
  AI_PROVIDERS,
  BUILTIN_MODELS,
  CREATIVITY,
  GEMINI_VOICES,
  OPENAI_VOICES,
  TASKS,
  isImageModel,
  isTextModel,
  isVoiceModel,
  providerLabel,
  type AiTask,
  type ProviderId,
} from "@/lib/ai-catalog";
import { ELEVEN_VOICES } from "@/lib/video/catalog";

const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";
const label = "mb-1 block text-[12px] font-medium text-slate-600";

export type KeyInfo = { id: string; name: string; provider: string; models: string[] };
export type Prefs = {
  writingModel: string;
  replyModel: string;
  clipModel: string;
  creativity: string;
  brandVoice: string;
  imageModel: string;
  voiceModel: string;
  voiceName: string;
};

/** <select> with built-in models and every connected key's models. */
function ModelSelect({ name, value, onChange, keys }: { name?: string; value: string; onChange: (v: string) => void; keys: KeyInfo[] }) {
  const [filter, setFilter] = useState("");
  const f = filter.toLowerCase();
  return (
    <div className="space-y-1">
      {keys.some((k) => k.models.length > 30) && (
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter models… (e.g. gpt, claude, gemini, llama)"
          className={`${input} py-1 text-[12px]`}
        />
      )}
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)} className={input}>
        <optgroup label="Built-in (free, no key needed)">
          <option value="builtin">Default: {BUILTIN_MODELS[0].label}</option>
          {BUILTIN_MODELS.slice(1).map((m) => (
            <option key={m.id} value={`gateway:${m.id}`}>
              {m.label}
            </option>
          ))}
        </optgroup>
        {keys.map((k) => {
          const models = k.models.filter(isTextModel).filter((m) => !f || m.toLowerCase().includes(f) || value === `key:${k.id}:${m}`);
          return (
            <optgroup key={k.id} label={`${k.name} (${providerLabel(k.provider)})`}>
              {models.slice(0, 300).map((m) => (
                <option key={m} value={`key:${k.id}:${m}`}>
                  {m}
                </option>
              ))}
            </optgroup>
          );
        })}
        {/* Keep a saved choice selectable even if the filter hides it. */}
        {value.startsWith("key:") && !keys.some((k) => value.startsWith(`key:${k.id}:`)) && (
          <option value={value}>{value.split(":").slice(2).join(":")} (key removed)</option>
        )}
      </select>
    </div>
  );
}

export function PreferencesForm({ initial, keys }: { initial: Prefs; keys: KeyInfo[] }) {
  const [state, action, pending] = useActionState(saveAiPreferences, undefined);
  const [p, setP] = useState(initial);
  const set = (k: keyof Prefs, v: string) => setP((x) => ({ ...x, [k]: v }));
  const field: Record<AiTask, keyof Prefs> = { writing: "writingModel", replies: "replyModel", clips: "clipModel" };

  return (
    <form action={action} className="space-y-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Model for each job</h2>
        <p className="text-[12px] text-slate-500">Connect a key below to use OpenAI, Claude, Gemini, Groq, OpenRouter and more. Built-in models are free.</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        {TASKS.map((t) => (
          <div key={t.id}>
            <span className={label}>{t.label}</span>
            <ModelSelect name={field[t.id]} value={p[field[t.id]]} onChange={(v) => set(field[t.id], v)} keys={keys} />
            <p className="mt-1 text-[11px] text-slate-500">{t.help}</p>
          </div>
        ))}
      </div>

      <MediaModels p={p} set={set} keys={keys} />

      <div>
        <span className={label}>Creativity</span>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-[12px] sm:w-fit">
          {CREATIVITY.map((c) => (
            <label
              key={c.id}
              className={`cursor-pointer rounded-md px-3 py-1 font-medium ${p.creativity === c.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}
            >
              <input type="radio" name="creativity" value={c.id} checked={p.creativity === c.id} onChange={() => set("creativity", c.id)} className="sr-only" />
              {c.label}
            </label>
          ))}
        </div>
      </div>

      <div>
        <label className={label} htmlFor="brandVoice">
          Brand voice <span className="font-normal text-slate-400">(added to every AI request: the biggest quality boost)</span>
        </label>
        <textarea
          id="brandVoice"
          name="brandVoice"
          rows={6}
          maxLength={3000}
          value={p.brandVoice}
          onChange={(e) => set("brandVoice", e.target.value)}
          className={input}
          placeholder={
            "What you sell and where: Home bakery in Chennai, custom cakes, eggless options.\nAudience: young families, office parties.\nTone: warm, playful, short sentences, 1-2 emojis.\nAlways mention: order on WhatsApp 98765 43210.\nNever: discounts above 20%, competitor names, slang."
          }
        />
        <p className="mt-1 text-[11px] text-slate-500">
          {p.brandVoice.length}/3000 · Facts written here (prices, contact, policies) are the only ones the AI may use.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          disabled={pending}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
        >
          {pending ? "Saving…" : "Save AI settings"}
        </button>
        {state?.message && <p className={`text-[12px] ${state.ok ? "text-emerald-700" : "text-red-600"}`}>{state.message}</p>}
      </div>
    </form>
  );
}

export function AddKeyForm() {
  const [state, action, pending] = useActionState(addAiKey, undefined);
  const [provider, setProvider] = useState<ProviderId>("google");
  const form = useRef<HTMLFormElement>(null);
  const def = AI_PROVIDERS.find((p) => p.id === provider)!;
  useEffect(() => {
    if (state?.ok) form.current?.reset();
  }, [state]);

  return (
    <form ref={form} action={action} className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-sm font-semibold text-slate-900">Connect an AI provider</h2>
      <div>
        <span className={label}>Provider</span>
        <select name="provider" value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)} className={input}>
          {AI_PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        {(def.note || def.keyUrl) && (
          <p className="mt-1 text-[11px] text-slate-500">
            {def.note}{" "}
            {def.keyUrl && (
              <a href={def.keyUrl} target="_blank" rel="noreferrer" className="text-indigo-600 underline">
                Get a key ↗
              </a>
            )}
          </p>
        )}
      </div>
      {provider === "custom" && (
        <div>
          <span className={label}>Base URL (OpenAI-compatible)</span>
          <input name="baseUrl" required placeholder="https://api.example.com/v1" className={input} />
        </div>
      )}
      <div>
        <span className={label}>API key</span>
        <input name="apiKey" type="password" autoComplete="off" required placeholder={def.keyHint} className={input} />
      </div>
      <div>
        <span className={label}>Name (optional)</span>
        <input name="name" maxLength={120} placeholder={def.label} className={input} />
      </div>
      <div className="flex items-center gap-3">
        <button
          disabled={pending}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
        >
          {pending ? "Checking key…" : "Connect"}
        </button>
        {state?.message && <p className={`text-[12px] ${state.ok ? "text-emerald-700" : "text-red-600"}`}>{state.message}</p>}
      </div>
      <p className="text-[11px] text-slate-400">
        The key is checked with the provider, then stored encrypted. It&apos;s never shown again; usage is billed by the provider to your account.
      </p>
    </form>
  );
}

export function RefreshModelsButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const fd = new FormData();
            fd.set("id", id);
            const r = await refreshAiModels(fd);
            setMsg(r.message);
            router.refresh();
          })
        }
        className="rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
      >
        {pending ? "Checking…" : "Test & refresh models"}
      </button>
      {msg && <span className="text-[11px] text-slate-500">{msg}</span>}
    </span>
  );
}

/** Try a prompt against any model (streams the answer). */
export function Playground({ keys }: { keys: KeyInfo[] }) {
  const [model, setModel] = useState("builtin");
  const [prompt, setPrompt] = useState("Write an Instagram caption announcing our weekend sale.");
  const [out, setOut] = useState("");
  const [meta, setMeta] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);

  async function run() {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setOut("");
    setMeta(null);
    const t0 = performance.now();
    try {
      const res = await fetch("/api/ai/playground", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, modelRef: model }),
        signal: c.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setMeta(`Error: ${j?.error ?? res.status}`);
        return;
      }
      const used = res.headers.get("x-ai-model");
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let text = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        setOut(text);
      }
      setMeta(`${used ?? "model"} · ${((performance.now() - t0) / 1000).toFixed(1)}s · ${text.length} characters`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setMeta("Couldn't reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Playground</h2>
        <p className="text-[12px] text-slate-500">Compare models on your own prompt. Your brand voice and creativity are applied.</p>
      </div>
      <div className="grid gap-2 lg:grid-cols-[18rem_1fr]">
        <ModelSelect value={model} onChange={setModel} keys={keys} />
        <textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={4000} className={input} />
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={run}
          disabled={busy || !prompt.trim()}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          {busy ? "Generating…" : "Run"}
        </button>
        {busy && (
          <button type="button" onClick={() => ctrl.current?.abort()} className="text-[12px] text-slate-500 hover:text-slate-800">
            Stop
          </button>
        )}
        {meta && <span className={`text-[11px] ${meta.startsWith("Error") ? "text-red-600" : "text-slate-500"}`}>{meta}</span>}
      </div>
      {out && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-[13px] text-slate-800 ring-1 ring-slate-100">{out}</p>}
    </div>
  );
}

/** Image and voiceover model choices (used by AI Create, reels and automations). */
function MediaModels({ p, set, keys }: { p: Prefs; set: (k: keyof Prefs, v: string) => void; keys: KeyInfo[] }) {
  const imageKeys = keys.map((k) => ({ ...k, models: k.models.filter((m) => isImageModel(k.provider, m)) })).filter((k) => k.models.length);
  const voiceKeys = keys.map((k) => ({ ...k, models: k.models.filter((m) => isVoiceModel(k.provider, m)) })).filter((k) => k.models.length);
  const voiceProvider = keys.find((k) => p.voiceModel.startsWith(`key:${k.id}:`))?.provider;
  const voices: { id: string; name: string }[] =
    voiceProvider === "openai"
      ? OPENAI_VOICES.map((v) => ({ id: v, name: v }))
      : voiceProvider === "google"
        ? GEMINI_VOICES.map((v) => ({ id: v, name: v }))
        : voiceProvider === "elevenlabs"
          ? ELEVEN_VOICES
          : [];
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <div>
        <span className={label}>Image model</span>
        <select name="imageModel" value={p.imageModel} onChange={(e) => set("imageModel", e.target.value)} className={input}>
          <option value="">Auto (first image model on your keys)</option>
          <option value="none">None (no AI images)</option>
          {imageKeys.map((k) => (
            <optgroup key={k.id} label={`${k.name} (${providerLabel(k.provider)})`}>
              {k.models.map((m) => (
                <option key={m} value={`key:${k.id}:${m}`}>
                  {m}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-slate-500">
          {imageKeys.length ? "AI Create posts, reel scenes and the automation image step." : "Connect an OpenAI or Google Gemini key for images."}
        </p>
      </div>
      <div>
        <span className={label}>Voiceover</span>
        <select
          name="voiceModel"
          value={p.voiceModel}
          onChange={(e) => {
            set("voiceModel", e.target.value);
            set("voiceName", "");
          }}
          className={input}
        >
          <option value="">No voiceover (captions only)</option>
          <option value="espeak">Free robotic voice (espeak)</option>
          {voiceKeys.map((k) => (
            <optgroup key={k.id} label={`${k.name} (${providerLabel(k.provider)})`}>
              {k.models.map((m) => (
                <option key={m} value={`key:${k.id}:${m}`}>
                  {m}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-slate-500">Narration for AI reels.</p>
      </div>
      <div>
        <span className={label}>Voice</span>
        <select name="voiceName" value={p.voiceName} onChange={(e) => set("voiceName", e.target.value)} className={input} disabled={!voices.length}>
          <option value="">{voices.length ? "Default" : "—"}</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
