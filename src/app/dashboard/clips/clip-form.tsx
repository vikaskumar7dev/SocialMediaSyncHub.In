"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClipJob } from "@/app/actions/clips";
import { ASPECTS, DEFAULT_CLIP_OPTIONS, MAX_SOURCE_MINUTES } from "@/lib/clips/types";
import { MediaPicker, type UploadedMedia } from "../social/compose/media-picker";

const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";
const label = "mb-1 block text-[12px] font-medium text-slate-600";

const LENGTHS = [
  { id: "short", label: "15–30 s", min: 15, max: 30 },
  { id: "medium", label: "20–60 s", min: 20, max: 60 },
  { id: "long", label: "45–90 s", min: 45, max: 90 },
];

export function ClipForm({ recent, hasTranscriber }: { recent: UploadedMedia[]; hasTranscriber: boolean }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(createClipJob, undefined);
  const [source, setSource] = useState<"upload" | "url">("upload");
  const [media, setMedia] = useState<UploadedMedia[]>([]);
  const [length, setLength] = useState("medium");
  const [aspect, setAspect] = useState<string>(DEFAULT_CLIP_OPTIONS.aspect);
  const len = LENGTHS.find((l) => l.id === length)!;
  const video = media.find((m) => m.kind === "VIDEO");

  useEffect(() => {
    if (state?.ok && state.id) router.push(`/dashboard/clips/${state.id}`);
  }, [state, router]);

  return (
    <form action={action} className="space-y-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">New clips</h2>
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-[12px]">
          {(
            [
              ["upload", "Upload / library"],
              ["url", "Video link"],
            ] as const
          ).map(([v, t]) => (
            <button
              key={v}
              type="button"
              onClick={() => setSource(v)}
              className={`rounded-md px-2.5 py-1 font-medium ${source === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {source === "upload" ? (
        <div>
          <MediaPicker
            value={media}
            onChange={(m) => setMedia(m.filter((x) => x.kind === "VIDEO").slice(-1))}
            recent={recent.filter((m) => m.kind === "VIDEO")}
          />
          {media.length === 0 && <p className="mt-1 text-[11px] text-slate-500">Upload a video (MP4/MOV, up to 200 MB) or pick one from your library.</p>}
          {video && <input type="hidden" name="mediaId" value={video.id} />}
        </div>
      ) : (
        <div>
          <span className={label}>Direct video link</span>
          <input name="url" type="url" placeholder="https://example.com/videos/webinar.mp4" className={input} />
          <p className="mt-1 text-[11px] text-slate-500">
            A link straight to a video file (MP4, MOV, WebM; up to 500 MB and {MAX_SOURCE_MINUTES} minutes), e.g. from Google Drive (public), Dropbox (dl=1) or
            your website. YouTube, TikTok and Instagram page links aren&apos;t supported: download your video there and upload it.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <span className={label}>Number of clips</span>
          <select name="count" defaultValue={DEFAULT_CLIP_OPTIONS.count} className={input}>
            {[1, 2, 3, 4, 5, 6, 8, 10].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <span className={label}>Clip length</span>
          <select value={length} onChange={(e) => setLength(e.target.value)} className={input}>
            {LENGTHS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <input type="hidden" name="minSeconds" value={len.min} />
          <input type="hidden" name="maxSeconds" value={len.max} />
        </div>
        <div>
          <span className={label}>Format</span>
          <select name="aspect" value={aspect} onChange={(e) => setAspect(e.target.value)} className={input}>
            {ASPECTS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
          <p className="mt-1 text-[11px] text-slate-500">{ASPECTS.find((a) => a.id === aspect)?.hint}</p>
        </div>
        <div>
          <span className={label}>Captions</span>
          <select name="captions" defaultValue="1" className={input} disabled={!hasTranscriber}>
            <option value="1">Burn in captions</option>
            <option value="0">No captions</option>
          </select>
          {!hasTranscriber && <p className="mt-1 text-[11px] text-amber-700">Needs a Groq or OpenAI key</p>}
        </div>
      </div>

      <div>
        <span className={label}>
          What should the clips be about? <span className="font-normal text-slate-400">(optional)</span>
        </span>
        <input name="focus" maxLength={300} placeholder="e.g. practical tips, funny moments, product demo, strong opinions" className={input} />
      </div>

      {!hasTranscriber && (
        <p className="rounded-lg bg-amber-50 p-2.5 text-[12px] text-amber-800 ring-1 ring-amber-200">
          For AI-chosen highlights and captions, connect a <strong>Groq</strong> (free tier) or <strong>OpenAI</strong> key under{" "}
          <a href="/dashboard/ai" className="underline">
            AI → Models &amp; keys
          </a>
          . Without one, clips are cut at natural pauses in the audio.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          disabled={pending || (source === "upload" && !video)}
          className="rounded-lg bg-indigo-600 px-4 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
        >
          {pending ? "Starting…" : "✂ Create clips"}
        </button>
        {state?.error && <p className="text-[12px] text-red-600">{state.error}</p>}
      </div>
    </form>
  );
}
