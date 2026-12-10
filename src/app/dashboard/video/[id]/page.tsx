import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { PageHeader, btn } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { TEMPLATES, THEMES, VIDEO_STAGES, VISUAL_SOURCES, type VideoInput } from "@/lib/video/catalog";
import type { VideoOutput } from "@/lib/video/engine";
import { AutoRefresh } from "../../social/inbox/auto-refresh";
import { serializeMedia } from "@/lib/media";
import { videoModelOptions } from "@/lib/video/providers";
import { mmss, type SeriesInput, type SeriesOutput } from "@/lib/video/series";
import { SeriesEditor, type PartView } from "../series";

export const metadata: Metadata = { title: "Video" };
type Props = { params: Promise<{ id: string }> };

export default function VideoJobPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <Suspense
        fallback={
          <SkeletonRegion label="Loading…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <Job {...props} />
      </Suspense>
    </div>
  );
}

async function Job({ params }: Props) {
  const user = await requireUser();
  const { id } = await params;
  const j = await prisma.creativeJob.findFirst({ where: { id, userId: user.id, type: { in: ["video", "vedit", "audio", "series"] } } });
  if (!j) notFound();
  if (j.type === "series") return <Series j={j} userId={user.id} />;
  const out = (j.output as VideoOutput | null) ?? {};
  const input = j.input as Partial<VideoInput>;
  const running = j.status !== "DONE" && j.status !== "FAILED";
  const isVideo = j.type === "video";
  const idx = VIDEO_STAGES.findIndex((s) => s.s === j.status);
  const caption = [out.caption, out.hashtags].filter(Boolean).join("\n\n");
  const vertical = input.format === "9:16" || input.format === "4:5";

  return (
    <>
      {running && <AutoRefresh everyMs={3000} href={`/dashboard/video/${j.id}`} />}
      <PageHeader
        title={out.title || j.title}
        description={
          isVideo ? `${input.format} · ${input.seconds}s · ${VISUAL_SOURCES.find((v) => v.id === input.source)?.label} · ${input.theme?.name ?? ""}` : undefined
        }
        actions={
          <Link href={`/dashboard/video?tab=${j.type === "video" ? "create" : j.type === "vedit" ? "edit" : "audio"}`} className={btn.secondary}>
            ← Video Studio
          </Link>
        }
      />
      <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        {isVideo && (
          <ol className="mb-3 flex flex-wrap items-center gap-1 text-[12px]">
            {VIDEO_STAGES.map((st, i) => {
              const done = j.status === "DONE" || (idx > i && j.status !== "FAILED");
              const cur = idx === i && running;
              return (
                <li key={st.s} className="flex items-center gap-1">
                  <span
                    className={`grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold ${done ? "bg-emerald-500 text-white" : cur ? "animate-pulse bg-indigo-600 text-white" : "bg-slate-200 text-slate-500"}`}
                  >
                    {done ? "✓" : i + 1}
                  </span>
                  <span className={cur ? "font-semibold text-slate-900" : "text-slate-500"}>{st.l}</span>
                  {i < VIDEO_STAGES.length - 1 && <span className="mx-1 text-slate-300">→</span>}
                </li>
              );
            })}
          </ol>
        )}
        <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full rounded-full ${j.status === "FAILED" ? "bg-red-500" : "bg-indigo-500"}`} style={{ width: `${j.progress}%` }} />
        </div>
        <p className={`mt-2 text-[12px] ${j.status === "FAILED" ? "text-red-600" : "text-slate-600"}`}>
          {j.status === "FAILED" ? j.error : (j.message ?? "Queued…")}
        </p>
        {out.notes?.length ? (
          <ul className="mt-1 list-disc pl-5 text-[11px] text-amber-700">
            {out.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className={`grid gap-4 ${vertical ? "lg:grid-cols-[20rem_1fr]" : "lg:grid-cols-[minmax(0,40rem)_1fr]"}`}>
        <div className="space-y-2">
          <div className={`${vertical ? "aspect-[9/16]" : "aspect-video"} overflow-hidden rounded-xl bg-black ring-1 ring-slate-200`}>
            {out.mediaId ? (
              <video src={`/api/media/${out.mediaId}`} controls preload="metadata" className="h-full w-full object-contain" />
            ) : (
              <div className="grid h-full place-items-center text-[12px] text-slate-400">{running ? "Making your video…" : "No video"}</div>
            )}
          </div>
          {out.mediaId && (
            <div className="flex gap-1.5">
              <Link href={`/dashboard/social/compose?${new URLSearchParams({ media: out.mediaId, text: caption })}`} className={`${btn.primary} flex-1`}>
                Post it
              </Link>
              <a href={`/api/media/${out.mediaId}`} download className={btn.secondary}>
                Download
              </a>
              <Link href="/dashboard/video?tab=edit" className={btn.secondary}>
                Edit
              </Link>
            </div>
          )}
          {out.credits?.length ? <p className="text-[11px] text-slate-500">Stock footage: {out.credits.join(", ")}</p> : null}
        </div>
        <div className="space-y-3">
          {caption && (
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <p className="mb-1 text-[12px] font-semibold text-slate-800">Caption</p>
              <p className="text-[13px] whitespace-pre-wrap text-slate-700">{caption}</p>
            </div>
          )}
          {out.scenes?.length ? (
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <p className="mb-2 text-[12px] font-semibold text-slate-800">Scenes</p>
              <ol className="space-y-2 text-[13px]">
                {out.scenes.map((sc, i) => {
                  const v = out.visuals?.[i];
                  return (
                    <li key={i} className="flex gap-2">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-indigo-100 text-[10px] font-bold text-indigo-700">{i + 1}</span>
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{sc.headline}</p>
                        <p className="text-slate-700">{sc.narration}</p>
                        <p className="text-[11px] text-slate-500">
                          {sc.layout} · {v ? (v.kind === "motion" ? "motion graphics" : v.kind) : "…"}
                          {out.durations?.[i] ? ` · ${out.durations[i].toFixed(1)}s` : ""}
                          {typeof out.voice?.[i] === "number" && out.voice[i]! > 0 ? " · 🎙️" : ""}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

const SERIES_STAGES = [
  { s: "TRANSCRIBING", l: "Transcribe" },
  { s: "SPLITTING", l: "Find cut points" },
  { s: "DONE", l: "Review & render" },
];

async function Series({
  j,
  userId,
}: {
  j: { id: string; title: string; status: string; progress: number; message: string | null; error: string | null; input: unknown; output: unknown };
  userId: string;
}) {
  const i = j.input as SeriesInput;
  const out = (j.output as SeriesOutput | null) ?? {};
  const parts = out.parts ?? [];
  const jobIds = parts.flatMap((p) => (p.jobId ? [p.jobId] : []));
  const [jobs, images, videoModels, versions, presets] = await Promise.all([
    prisma.creativeJob.findMany({ where: { id: { in: jobIds }, userId } }),
    prisma.media.findMany({ where: { userId, kind: "IMAGE" }, orderBy: { createdAt: "desc" }, take: 24 }),
    videoModelOptions(userId),
    prisma.media.findMany({
      where: { userId, id: { in: [i.audioMediaId, ...(out.edits ?? []).flatMap((e) => (e.mediaId ? [e.mediaId] : []))] } },
      select: { id: true, originalName: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.videoPreset.findMany({ where: { userId, kind: { in: ["template", "theme"] } }, orderBy: { createdAt: "desc" } }),
  ]);
  const busy = j.status !== "DONE" && j.status !== "FAILED";
  const partBusy = jobs.some((x) => x.status !== "DONE" && x.status !== "FAILED");
  const views: PartView[] = parts.map((p, index) => {
    const transcript = (out.sentences ?? [])
      .slice(p.first, p.last + 1)
      .map((s) => s.text)
      .join("\n");
    const vj = jobs.find((x) => x.id === p.jobId);
    return {
      index,
      title: p.title,
      summary: p.summary,
      start: p.start,
      end: p.end,
      script: p.script,
      transcript,
      subtitles: p.subtitles ?? "",
      hook: p.hook,
      job: vj
        ? {
            id: vj.id,
            status: vj.status,
            progress: vj.progress,
            message: vj.message,
            error: vj.error,
            mediaId: (vj.output as { mediaId?: string } | null)?.mediaId,
          }
        : undefined,
    };
  });
  const audioId = out.audioMediaId ?? i.audioMediaId;
  const stage = SERIES_STAGES.findIndex((s) => s.s === j.status);
  return (
    <>
      {(busy || partBusy) && <AutoRefresh everyMs={4000} href={`/dashboard/video/${j.id}`} />}
      <PageHeader
        title={`📚 ${j.title}`}
        description={`${i.language} · ${out.duration ? mmss(out.duration) : "…"} · ${parts.length || "…"} parts of ~${i.partSeconds}s`}
        actions={
          <Link href="/dashboard/video?tab=series" className={btn.secondary}>
            ← Video Studio
          </Link>
        }
      />
      <div className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <ol className="flex flex-wrap items-center gap-1 text-[12px]">
          {SERIES_STAGES.map((st, k) => (
            <li
              key={st.s}
              className={`rounded-full px-2 py-0.5 ${k < stage || j.status === "DONE" ? "bg-emerald-50 text-emerald-700" : k === stage ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500"}`}
            >
              {st.l}
            </li>
          ))}
          {j.status === "EDITING" && <li className="rounded-full bg-amber-500 px-2 py-0.5 text-white">Editing audio</li>}
        </ol>
        <p className={`text-[13px] ${j.status === "FAILED" ? "text-red-600" : "text-slate-700"}`}>
          {j.status === "FAILED" ? j.error : `${j.message ?? "Queued"}${busy ? ` · ${j.progress}%` : ""}`}
        </p>
        {j.status === "DONE" && j.error && <p className="text-[12px] text-red-600">{j.error}</p>}
        {busy && (
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${j.progress}%` }} />
          </div>
        )}
        <audio src={`/api/media/${audioId}`} controls preload="none" className="w-full" />
        {(out.notes ?? []).map((n, k) => (
          <p key={k} className="text-[12px] text-amber-700">
            {n}
          </p>
        ))}
      </div>
      {(parts.length > 0 || j.status === "DONE") && (
        <SeriesEditor
          id={j.id}
          busy={busy}
          language={i.language}
          partSeconds={i.partSeconds}
          hookStyle={i.hookStyle}
          parts={views}
          versions={versions.map((v, k) => ({
            mediaId: v.id,
            label: k === 0 ? `Original · ${v.originalName}` : `Edit ${k} · ${v.originalName}`,
            current: v.id === audioId,
          }))}
          edits={(out.edits ?? []).map((e) => ({ prompt: e.prompt, summary: e.summary, error: e.error, at: e.at }))}
          videoModels={videoModels}
          images={images.map(serializeMedia)}
          myTemplates={presets
            .filter((p) => p.kind === "template")
            .map((p) => ({ ...(p.data as object), id: p.id, name: p.name }) as (typeof TEMPLATES)[number])}
          myThemes={presets.filter((p) => p.kind === "theme").map((p) => ({ ...(p.data as object), id: p.id, name: p.name }) as (typeof THEMES)[number])}
        />
      )}
    </>
  );
}
