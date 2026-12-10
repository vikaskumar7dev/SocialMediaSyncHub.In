"use client";

import { useRef, useState } from "react";
import { uploadPresigned } from "@vercel/blob/client";

/** How many uploads the composer page preloads (keep in sync with compose/page.tsx). */
const RECENT_PAGE = 30;
/** Files larger than 4 MB bypass the Vercel Serverless 4.5 MB body limit via direct Blob upload. */
const SERVER_UPLOAD_MAX = 4 * 1024 * 1024;
const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/ogg": "ogg",
};
import { CAROUSEL_MAX, UPLOAD_LIMITS, formatBytes } from "@/lib/meta/rules";
import { OptimizeMenu } from "./optimize-menu";

export type UploadedMedia = {
  id: string;
  kind: "IMAGE" | "VIDEO";
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  originalName: string;
  url: string;
};

const ACCEPT = [...UPLOAD_LIMITS.imageMimes, ...UPLOAD_LIMITS.videoMimes].join(",");

/** Reads dimensions/duration in the browser so problems show up before uploading. */
function probe(file: File): Promise<{ width?: number; height?: number; duration?: number }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const done = (v: { width?: number; height?: number; duration?: number }) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => done({});
      img.src = url;
    } else {
      const v = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
      v.preload = "metadata";
      v.onloadedmetadata = () =>
        done({
          width: v instanceof HTMLVideoElement ? v.videoWidth : undefined,
          height: v instanceof HTMLVideoElement ? v.videoHeight : undefined,
          duration: v.duration,
        });
      v.onerror = () => done({});
      v.src = url;
    }
  });
}

type ProbeMeta = { width?: number; height?: number; duration?: number };

async function clientCheck(file: File): Promise<{ error: string | null; meta?: ProbeMeta }> {
  const isImage = UPLOAD_LIMITS.imageMimes.includes(file.type);
  const isVideo = UPLOAD_LIMITS.videoMimes.includes(file.type);
  if (!isImage && !isVideo) return { error: `${file.name}: unsupported file. Use JPEG, PNG or GIF images, or MP4/MOV videos.` };
  if (isImage && file.size > UPLOAD_LIMITS.imageMaxBytes)
    return { error: `${file.name} is ${formatBytes(file.size)}; images can be at most ${formatBytes(UPLOAD_LIMITS.imageMaxBytes)}.` };
  if (isVideo && file.size > UPLOAD_LIMITS.videoMaxBytes)
    return { error: `${file.name} is ${formatBytes(file.size)}; videos can be at most ${formatBytes(UPLOAD_LIMITS.videoMaxBytes)}.` };
  const meta = await probe(file);
  if (isImage) {
    if (!meta.width || !meta.height) return { error: `${file.name} can't be read. It may be damaged.` };
    if (meta.width < UPLOAD_LIMITS.imageMinSide || meta.height < UPLOAD_LIMITS.imageMinSide) {
      return { error: `${file.name} is ${meta.width}×${meta.height}px; images must be at least ${UPLOAD_LIMITS.imageMinSide}px on each side.` };
    }
  }
  if (isVideo && meta.duration !== undefined && !(meta.duration > 0)) return { error: `${file.name} can't be played. It may be damaged.` };
  return { error: null, meta };
}

function uploadViaServer(file: File, onProgress: (pct: number) => void, register: (h: { abort: () => void }) => void) {
  return new Promise<UploadedMedia>((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    const xhr = new XMLHttpRequest();
    register(xhr);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let body: { media?: UploadedMedia; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && body.media) resolve(body.media);
      else reject(new Error(`${file.name}: ${body.error ?? `upload failed (${xhr.status})`}`));
    };
    xhr.onerror = () => reject(new Error(`${file.name}: upload failed. Check your connection.`));
    xhr.onabort = () => reject(new Error("Upload cancelled."));
    xhr.open("POST", "/api/media");
    xhr.send(form);
  });
}

async function uploadOne(file: File, meta: ProbeMeta | undefined, onProgress: (pct: number) => void, register: (h: { abort: () => void }) => void) {
  if (file.size > SERVER_UPLOAD_MAX) {
    const prep = await fetch("/api/media/blob");
    if (prep.ok) {
      const cfg = (await prep.json()) as { enabled?: boolean; userId?: string; id?: string };
      const ext = MIME_TO_EXT[file.type];
      if (cfg.enabled && cfg.userId && cfg.id && ext) {
        const controller = new AbortController();
        register(controller);
        try {
          await uploadPresigned(`uploads/${cfg.userId}/${cfg.id}.${ext}`, file, {
            access: "private",
            handleUploadUrl: "/api/media/blob",
            contentType: file.type,
            multipart: file.size > 5 * 1024 * 1024,
            abortSignal: controller.signal,
            onUploadProgress: (e) => onProgress(Math.min(99, Math.round(e.percentage))),
          });
        } catch (e) {
          if (controller.signal.aborted) throw new Error("Upload cancelled.");
          throw new Error(`${file.name}: ${e instanceof Error ? e.message : "upload failed"}`);
        }
        const fin = await fetch("/api/media", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            blobId: cfg.id,
            ext,
            originalName: file.name,
            width: meta?.width,
            height: meta?.height,
            duration: meta?.duration,
          }),
          signal: controller.signal,
        });
        const body = (await fin.json().catch(() => ({}))) as { media?: UploadedMedia; error?: string };
        if (!fin.ok || !body.media) throw new Error(`${file.name}: ${body.error ?? `upload failed (${fin.status})`}`);
        onProgress(100);
        return body.media;
      }
    }
  }
  return uploadViaServer(file, onProgress, register);
}

/** Uploads one audio file (story narration) with the same direct-to-storage path as large videos. */
export async function uploadAudioFile(file: File, onProgress: (pct: number) => void): Promise<UploadedMedia> {
  const type = file.type || (/\.mp3$/i.test(file.name) ? "audio/mpeg" : /\.m4a$/i.test(file.name) ? "audio/mp4" : /\.wav$/i.test(file.name) ? "audio/wav" : "");
  if (!UPLOAD_LIMITS.audioMimes.includes(type)) throw new Error(`${file.name}: use an MP3, M4A, WAV or OGG audio file.`);
  if (file.size > UPLOAD_LIMITS.videoMaxBytes) throw new Error(`${file.name} is ${formatBytes(file.size)}; audio can be at most ${formatBytes(UPLOAD_LIMITS.videoMaxBytes)}.`);
  const typed = file.type ? file : new File([file], file.name, { type });
  const meta = await probe(typed);
  return uploadOne(typed, meta, onProgress, () => undefined);
}

export function MediaPicker({
  value,
  onChange,
  recent,
  error,
}: {
  value: UploadedMedia[];
  onChange: (m: UploadedMedia[]) => void;
  recent: UploadedMedia[];
  error?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<{ abort: () => void } | null>(null);
  const cancelled = useRef(false);
  const [progress, setProgress] = useState<{
    index: number;
    total: number;
    pct: number;
  } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [drag, setDrag] = useState(false);
  const [library, setLibrary] = useState(recent);
  const [showLibrary, setShowLibrary] = useState(false);
  // The page preloads the newest uploads; older ones load on demand.
  const [cursor, setCursor] = useState<string | null>(recent.length >= RECENT_PAGE ? recent[recent.length - 1].id : null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");

  async function loadMore() {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError("");
    try {
      const res = await fetch(`/api/media?cursor=${encodeURIComponent(cursor)}&limit=${RECENT_PAGE}`);
      if (!res.ok) throw new Error();
      const data = (await res.json()) as {
        media: UploadedMedia[];
        nextCursor: string | null;
      };
      setLibrary((l) => [...l, ...data.media.filter((m) => !l.some((x) => x.id === m.id))]);
      setCursor(data.nextCursor);
    } catch {
      setMoreError("Couldn't load more uploads. Try again.");
    } finally {
      setLoadingMore(false);
    }
  }
  const room = CAROUSEL_MAX - value.length;

  async function uploadFiles(files: File[]) {
    const found: string[] = [];
    if (files.length > room) found.push(`You can attach ${room} more item${room === 1 ? "" : "s"} (max ${CAROUSEL_MAX}). Extra files were skipped.`);
    const batch = files.slice(0, Math.max(0, room));
    const ok: { file: File; meta?: ProbeMeta }[] = [];
    for (const f of batch) {
      const check = await clientCheck(f);
      if (check.error) found.push(check.error);
      else ok.push({ file: f, meta: check.meta });
    }
    setProblems(found);
    if (!ok.length) return;

    cancelled.current = false;
    let current = value;
    for (let i = 0; i < ok.length && !cancelled.current; i++) {
      setProgress({ index: i + 1, total: ok.length, pct: 0 });
      try {
        const media = await uploadOne(
          ok[i].file,
          ok[i].meta,
          (pct) => setProgress({ index: i + 1, total: ok.length, pct }),
          (x) => (xhrRef.current = x),
        );
        current = [...current, media];
        onChange(current);
        setLibrary((l) => [media, ...l.filter((x) => x.id !== media.id)]);
      } catch (e) {
        found.push((e as Error).message);
        setProblems([...found]);
      }
    }
    setProgress(null);
    xhrRef.current = null;
  }

  async function removeFromLibrary(m: UploadedMedia) {
    if (!window.confirm(`Delete "${m.originalName}" from your uploads? This can't be undone.`)) return;
    const res = await fetch(`/api/media/${m.id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setProblems([body.error ?? "Couldn't delete the file."]);
    setLibrary((l) => l.filter((x) => x.id !== m.id));
    onChange(value.filter((x) => x.id !== m.id));
  }

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  const toggleFromLibrary = (m: UploadedMedia) => {
    if (value.some((x) => x.id === m.id)) onChange(value.filter((x) => x.id !== m.id));
    else if (room > 0) onChange([...value, m]);
    else setProblems([`You can attach at most ${CAROUSEL_MAX} items.`]);
  };

  const shown = [...problems, ...(error ? [error] : [])];

  return (
    <div className="space-y-2">
      {value.map((m) => (
        <input key={m.id} type="hidden" name="mediaIds" value={m.id} />
      ))}

      {value.length > 0 && (
        <ol className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {value.map((m, i) => (
            <li key={m.id} className="group relative overflow-hidden rounded-lg bg-slate-100 ring-1 ring-slate-200">
              {m.kind === "IMAGE" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={m.url} alt={m.originalName} className="aspect-square w-full object-cover" />
              ) : (
                <video src={m.url} className="aspect-square w-full bg-black object-cover" muted />
              )}
              <OptimizeMenu
                media={m}
                onDone={(processed) => {
                  onChange(value.map((x) => (x.id === m.id ? processed : x)));
                  setLibrary((lib) => [processed, ...lib]);
                }}
              />
              <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 text-[11px] font-medium text-white">
                {i + 1}
                {m.kind === "VIDEO" && m.duration ? ` · ${m.duration.toFixed(0)}s` : ""}
              </span>
              <div className="absolute inset-x-0 bottom-0 flex justify-between bg-gradient-to-t from-black/70 to-transparent p-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
                <span className="flex gap-1">
                  <button
                    type="button"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                    aria-label="Move earlier"
                    className="rounded bg-white/90 px-1.5 text-xs disabled:opacity-40"
                  >
                    ←
                  </button>
                  <button
                    type="button"
                    disabled={i === value.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label="Move later"
                    className="rounded bg-white/90 px-1.5 text-xs disabled:opacity-40"
                  >
                    →
                  </button>
                </span>
                <button
                  type="button"
                  onClick={() => onChange(value.filter((x) => x.id !== m.id))}
                  aria-label={`Remove ${m.originalName}`}
                  className="rounded bg-white/90 px-1.5 text-xs text-red-600"
                >
                  ✕
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}

      {room > 0 && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => !progress && input.current?.click()}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !progress && input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            if (!progress) uploadFiles(Array.from(e.dataTransfer.files ?? []));
          }}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-5 text-center transition ${
            drag ? "border-indigo-400 bg-indigo-50" : shown.length ? "border-red-300 bg-red-50/40" : "border-slate-300 hover:border-slate-400 hover:bg-slate-50"
          }`}
        >
          {progress ? (
            <div className="w-full max-w-xs">
              <p className="text-sm text-slate-700">
                Uploading {progress.total > 1 ? `${progress.index} of ${progress.total}` : ""}… {progress.pct}%
              </p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progress.pct}%` }} />
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cancelled.current = true;
                  xhrRef.current?.abort();
                }}
                className="mt-2 text-xs font-medium text-slate-500 hover:text-slate-800"
              >
                Cancel
              </button>
            </div>
          ) : (
            <>
              <p className="text-sm font-medium text-slate-700">{value.length ? "Add more photos" : "Drop photos or a video here, or click to choose"}</p>
              <p className="mt-1 text-xs text-slate-500">
                Up to {CAROUSEL_MAX} photos for a carousel, or one video · JPEG/PNG/GIF ≤ {formatBytes(UPLOAD_LIMITS.imageMaxBytes)} · MP4/MOV ≤{" "}
                {formatBytes(UPLOAD_LIMITS.videoMaxBytes)}
              </p>
            </>
          )}
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) uploadFiles(files);
            }}
          />
        </div>
      )}

      {shown.length > 0 && (
        <ul className="space-y-0.5 text-xs text-red-600">
          {shown.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {library.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowLibrary((v) => !v)} className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
            {showLibrary ? "Hide" : "Choose from"} your uploads ({library.length}
            {cursor ? "+" : ""})
          </button>
          {showLibrary && (
            <ul className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
              {library.map((m) => {
                const picked = value.findIndex((x) => x.id === m.id);
                return (
                  <li key={m.id} className="group relative">
                    <button
                      type="button"
                      title={m.originalName}
                      onClick={() => toggleFromLibrary(m)}
                      aria-pressed={picked >= 0}
                      className={`block aspect-square w-full overflow-hidden rounded-md ring-2 ${picked >= 0 ? "ring-indigo-500" : "ring-transparent hover:ring-slate-300"}`}
                    >
                      {m.kind === "IMAGE" ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={m.url} alt="" loading="lazy" decoding="async" className="h-full w-full bg-slate-100 object-cover" />
                      ) : (
                        <span className="grid h-full w-full place-items-center bg-slate-800 text-xs font-medium text-white">▶ Video</span>
                      )}
                    </button>
                    {picked >= 0 && (
                      <span className="pointer-events-none absolute top-1 left-1 grid h-5 w-5 place-items-center rounded-full bg-indigo-600 text-[11px] font-semibold text-white">
                        {picked + 1}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => removeFromLibrary(m)}
                      aria-label={`Delete ${m.originalName}`}
                      className="absolute top-1 right-1 hidden rounded bg-white/90 px-1 text-xs text-red-600 shadow group-hover:block"
                    >
                      ✕
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {showLibrary && (cursor || moreError) && (
            <div className="mt-2 flex items-center gap-3">
              {cursor && (
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-xs font-medium text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-60"
                >
                  {loadingMore && <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />}
                  {loadingMore ? "Loading…" : "Load older uploads"}
                </button>
              )}
              {moreError && <span className="text-xs text-red-600">{moreError}</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
