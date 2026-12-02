"use client";

import { useEffect, useRef, useState } from "react";
import { MEDIA_PRESETS, type MediaPreset } from "@/lib/media-presets";
import type { UploadedMedia } from "./media-picker";

/**
 * "⚙ Optimize" for an attached photo/video: convert, compress or crop it with ffmpeg (Vercel Sandbox).
 * The processed file replaces this item in the post; the original stays in the library.
 */
export function OptimizeMenu({ media, onDone }: { media: UploadedMedia; onDone: (m: UploadedMedia) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<MediaPreset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  async function run(preset: MediaPreset) {
    setBusy(preset);
    setError(null);
    setOpen(false);
    try {
      const res = await fetch(`/api/media/${media.id}/process`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ preset }),
      });
      const body = (await res.json().catch(() => ({}))) as { media?: UploadedMedia; error?: string };
      if (!res.ok || !body.media) throw new Error(body.error ?? `Processing failed (${res.status}).`);
      onDone(body.media);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Processing failed.");
    } finally {
      setBusy(null);
    }
  }

  const options = MEDIA_PRESETS.filter((p) => p.kinds.includes(media.kind));

  return (
    <div ref={ref} className="absolute top-1 right-1 z-10">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={!!busy}
        title="Optimize: convert, compress or crop"
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded bg-white/90 px-1.5 text-xs font-medium text-slate-700 shadow-sm hover:bg-white disabled:opacity-60"
      >
        ⚙
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1 w-56 rounded-lg bg-white p-1 text-left shadow-lg ring-1 ring-slate-200">
          <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Optimize {media.kind === "VIDEO" ? "video" : "photo"}</p>
          {options.map((p) => (
            <button
              key={p.key}
              type="button"
              role="menuitem"
              onClick={() => run(p.key)}
              className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-indigo-50"
            >
              <span className="block text-[13px] font-medium text-slate-800">{p.label}</span>
              <span className="block text-[11px] text-slate-500">{p.hint}</span>
            </button>
          ))}
        </div>
      )}
      {busy && (
        <span className="absolute top-0 right-7 whitespace-nowrap rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
          {MEDIA_PRESETS.find((p) => p.key === busy)?.label}…
        </span>
      )}
      {error && (
        <button
          type="button"
          onClick={() => setError(null)}
          title={error}
          className="absolute top-6 right-0 w-44 rounded bg-red-600 px-1.5 py-1 text-left text-[10px] leading-tight text-white shadow"
        >
          {error.slice(0, 140)} ✕
        </button>
      )}
    </div>
  );
}
