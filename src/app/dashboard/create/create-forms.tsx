"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createReel, generatePost } from "@/app/actions/create";

const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";
const label = "mb-1 block text-[12px] font-medium text-slate-600";
const TONES = ["", "friendly", "professional", "witty", "persuasive", "inspirational", "urgent"];
const PLATFORMS = ["Instagram", "Facebook", "LinkedIn", "Threads", "YouTube"];

function Spinner() {
  return <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white align-[-2px]" />;
}

export function PostCreator({ imageReady }: { imageReady: boolean }) {
  const [state, action, pending] = useActionState(generatePost, undefined);
  const [chosen, setChosen] = useState(0);
  const draft = state?.ok ? state.draft : null;
  const caption = draft ? `${draft.variants[chosen] ?? ""}${draft.hashtags ? `\n\n${draft.hashtags}` : ""}` : "";
  const composeHref = draft ? `/dashboard/social/compose?${new URLSearchParams({ text: caption, ...(draft.media ? { media: draft.media.id } : {}) })}` : "#";

  return (
    <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">✨ AI post</h2>
        <p className="text-[12px] text-slate-500">3 caption options, hashtags and an AI image, ready for the composer.</p>
      </div>
      <form action={action} className="space-y-2.5">
        <div>
          <span className={label}>What&apos;s the post about?</span>
          <textarea
            name="brief"
            required
            rows={3}
            maxLength={1500}
            className={input}
            placeholder="e.g. Launching our new mango cheesecake this Friday, limited batch, order on WhatsApp"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 text-[12px]">
          {PLATFORMS.map((p) => (
            <label
              key={p}
              className="flex items-center gap-1 rounded-full px-2 py-0.5 ring-1 ring-slate-200 has-[:checked]:bg-indigo-50 has-[:checked]:ring-indigo-300"
            >
              <input type="checkbox" name="platforms" value={p} defaultChecked={p === "Instagram"} className="accent-indigo-600" />
              {p}
            </label>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <div>
            <span className={label}>Tone</span>
            <select name="tone" className={`${input} capitalize`}>
              {TONES.map((t) => (
                <option key={t} value={t}>
                  {t || "Any"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Image</span>
            <select name="image" defaultValue={imageReady ? "1" : "0"} className={input} disabled={!imageReady}>
              <option value="1">Generate an AI image</option>
              <option value="0">Text only</option>
            </select>
          </div>
          <div>
            <span className={label}>Image shape</span>
            <select name="aspect" defaultValue="4:5" className={input}>
              <option value="1:1">1:1 square</option>
              <option value="4:5">4:5 portrait</option>
              <option value="9:16">9:16 story</option>
              <option value="16:9">16:9 wide</option>
            </select>
          </div>
        </div>
        {!imageReady && (
          <p className="text-[11px] text-amber-700">
            For AI images, choose an Image model under{" "}
            <Link href="/dashboard/ai" className="underline">
              AI → Models &amp; keys
            </Link>
            .
          </p>
        )}
        <button
          disabled={pending}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
        >
          {pending ? (
            <>
              <Spinner /> Creating… (images take ~20s)
            </>
          ) : (
            "Create post"
          )}
        </button>
        {state && !state.ok && <p className="text-[12px] text-red-600">{state.error}</p>}
      </form>

      {draft && (
        <div className="grid gap-3 border-t border-slate-100 pt-3 md:grid-cols-[1fr_14rem]">
          <div className="space-y-2">
            {draft.variants.map((v, i) => (
              <label
                key={i}
                className="block cursor-pointer rounded-lg p-2.5 text-[13px] ring-1 ring-slate-200 has-[:checked]:bg-indigo-50 has-[:checked]:ring-indigo-300"
              >
                <input type="radio" name="variant" checked={chosen === i} onChange={() => setChosen(i)} className="mr-2 accent-indigo-600" />
                <span className="whitespace-pre-wrap text-slate-800">{v}</span>
              </label>
            ))}
            {draft.hashtags && <p className="text-[12px] text-indigo-700">{draft.hashtags}</p>}
          </div>
          <div className="space-y-2">
            {draft.media ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={draft.media.url} alt="AI image" className="w-full rounded-lg ring-1 ring-slate-200" />
            ) : draft.imageError ? (
              <p className="rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800">Image: {draft.imageError}</p>
            ) : null}
            <Link
              href={composeHref}
              className="block rounded-lg bg-indigo-600 px-3 py-1.5 text-center text-[13px] font-semibold text-white hover:bg-indigo-500"
            >
              Open in composer →
            </Link>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(caption)}
              className="w-full rounded-lg px-3 py-1.5 text-[12px] font-medium text-slate-600 ring-1 ring-slate-300 hover:bg-slate-50"
            >
              Copy caption
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ReelCreator({ imageReady, voice }: { imageReady: boolean; voice: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(createReel, undefined);
  useEffect(() => {
    if (state?.ok) router.push(`/dashboard/create/reel/${state.id}`);
  }, [state, router]);

  return (
    <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">🎬 AI reel</h2>
        <p className="text-[12px] text-slate-500">A finished 9:16 video: AI script, a picture for every scene, voiceover and captions.</p>
      </div>
      <form action={action} className="space-y-2.5">
        <div>
          <span className={label}>What&apos;s the reel about?</span>
          <textarea
            name="topic"
            required
            rows={3}
            maxLength={1500}
            className={input}
            placeholder="e.g. 3 mistakes that ruin homemade cakes, from a Chennai home baker"
          />
        </div>
        <div className="grid gap-2 sm:grid-cols-4">
          <div>
            <span className={label}>Length</span>
            <select name="seconds" defaultValue="30" className={input}>
              {[15, 30, 45, 60].map((s) => (
                <option key={s} value={s}>
                  {s} seconds
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Tone</span>
            <select name="tone" className={`${input} capitalize`}>
              {TONES.map((t) => (
                <option key={t} value={t}>
                  {t || "Any"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <span className={label}>Captions</span>
            <select name="captions" defaultValue="1" className={input}>
              <option value="1">Burn in captions</option>
              <option value="0">No captions</option>
            </select>
          </div>
          <div>
            <span className={label}>Visual style</span>
            <input name="style" maxLength={200} placeholder="e.g. warm photography" className={input} />
          </div>
        </div>
        <p className="text-[11px] text-slate-500">
          Images: {imageReady ? "AI-generated" : "colour backgrounds (no image model chosen)"} · Voice: {voice} ·{" "}
          <Link href="/dashboard/ai" className="underline">
            change
          </Link>
        </p>
        <button
          disabled={pending}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
        >
          {pending ? "Starting…" : "Create reel"}
        </button>
        {state && !state.ok && <p className="text-[12px] text-red-600">{state.error}</p>}
      </form>
    </section>
  );
}
