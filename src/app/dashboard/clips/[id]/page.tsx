import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { PageHeader, btn } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { CLIP_STAGES, fmtTime, type Clip, type ClipOptions, type ClipSegment, type ClipStatus } from "@/lib/clips/types";
import { AutoRefresh } from "../../social/inbox/auto-refresh";

export const metadata: Metadata = { title: "Clips" };

type Props = { params: Promise<{ id: string }> };

export default function ClipJobPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <Suspense
        fallback={
          <SkeletonRegion label="Loading clips…">
            <CardGridSkeleton count={3} />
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
  const job = await prisma.clipJob.findFirst({ where: { id, userId: user.id } });
  if (!job) notFound();
  const clips = (job.clips as Clip[] | null) ?? [];
  const opts = job.options as ClipOptions;
  const transcript = (job.transcript as ClipSegment[] | null) ?? [];
  const running = job.status !== "DONE" && job.status !== "FAILED";
  const stageIndex = CLIP_STAGES.findIndex((s) => s.status === (job.status as ClipStatus));
  const media = await prisma.media.findMany({ where: { id: { in: clips.flatMap((c) => (c.mediaId ? [c.mediaId] : [])) }, userId: user.id } });

  return (
    <>
      {running && <AutoRefresh everyMs={3000} href={`/dashboard/clips/${job.id}`} />}
      <PageHeader
        title={job.title}
        description={`${opts.count} clips · ${opts.minSeconds}–${opts.maxSeconds}s · ${opts.aspect}${opts.captions ? " · captions" : ""}${job.durationSec ? ` · source ${fmtTime(job.durationSec)}` : ""}`}
        actions={
          <Link href="/dashboard/clips" className={btn.secondary}>
            ← All videos
          </Link>
        }
      />

      {/* Progress */}
      <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <ol className="flex flex-wrap items-center gap-x-1 gap-y-2 text-[12px]">
          {CLIP_STAGES.map((s, i) => {
            const done = job.status === "DONE" || (stageIndex > i && job.status !== "FAILED");
            const current = stageIndex === i && running;
            return (
              <li key={s.status} className="flex items-center gap-1">
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold ${
                    done ? "bg-emerald-500 text-white" : current ? "animate-pulse bg-indigo-600 text-white" : "bg-slate-200 text-slate-500"
                  }`}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className={current ? "font-semibold text-slate-900" : "text-slate-500"}>{s.label}</span>
                {i < CLIP_STAGES.length - 1 && <span className="mx-1 text-slate-300">→</span>}
              </li>
            );
          })}
        </ol>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full transition-all ${job.status === "FAILED" ? "bg-red-500" : "bg-indigo-500"}`}
            style={{ width: `${job.progress}%` }}
          />
        </div>
        <p className={`mt-2 text-[12px] ${job.status === "FAILED" ? "text-red-600" : "text-slate-600"}`}>{job.status === "FAILED" ? job.error : job.message}</p>
      </div>

      {/* Clips */}
      {clips.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {clips.map((c, i) => {
            const m = media.find((x) => x.id === c.mediaId);
            const caption = [c.hook, ""].filter(Boolean).join("\n");
            return (
              <article key={i} className="flex flex-col overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
                <div
                  className={`relative bg-black ${opts.aspect === "9:16" ? "aspect-[9/16] max-h-[28rem]" : opts.aspect === "1:1" ? "aspect-square" : "aspect-video"}`}
                >
                  {m ? (
                    <video src={`/api/media/${m.id}`} controls preload="metadata" className="h-full w-full object-contain" />
                  ) : (
                    <div className="grid h-full place-items-center p-4 text-center text-[12px] text-slate-300">
                      {c.error ? `Couldn't cut: ${c.error}` : running ? "Cutting…" : "Not available"}
                    </div>
                  )}
                  <span className="absolute top-2 left-2 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                    {fmtTime(c.start)}–{fmtTime(c.end)} · {Math.round(c.end - c.start)}s
                  </span>
                  <span className="absolute top-2 right-2 rounded bg-indigo-600 px-1.5 py-0.5 text-[11px] font-bold text-white" title="AI virality score">
                    {c.score}
                  </span>
                </div>
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <h3 className="text-[13px] font-semibold text-slate-900">{c.title}</h3>
                  {c.hook && <p className="text-[12px] text-slate-700">{c.hook}</p>}
                  {c.reason && <p className="text-[11px] text-slate-500">{c.reason}</p>}
                  {m && (
                    <div className="mt-auto flex gap-1.5 pt-2">
                      <Link
                        href={`/dashboard/social/compose?media=${m.id}&text=${encodeURIComponent(caption)}`}
                        className={`${btn.primary} flex-1 py-1 text-[12px]`}
                      >
                        Create post
                      </Link>
                      <a href={`/api/media/${m.id}`} download={m.originalName} className={`${btn.secondary} py-1 text-[12px]`}>
                        Download
                      </a>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {transcript.length > 0 && (
        <details className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <summary className="cursor-pointer text-[13px] font-semibold text-slate-900">Transcript ({transcript.length} sentences)</summary>
          <ol className="mt-2 max-h-96 space-y-0.5 overflow-y-auto text-[12px]">
            {transcript.map((s, i) => {
              const inClip = clips.some((c) => s.start < c.end && s.end > c.start);
              return (
                <li key={i} className={`flex gap-2 rounded px-1 ${inClip ? "bg-indigo-50" : ""}`}>
                  <span className="w-12 shrink-0 font-mono text-slate-400">{fmtTime(s.start)}</span>
                  <span className="text-slate-700">{s.text}</span>
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </>
  );
}
