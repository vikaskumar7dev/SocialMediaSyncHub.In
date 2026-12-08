import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { PageHeader, btn } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import type { Scene } from "@/lib/creative/engine";
import { AutoRefresh } from "../../../social/inbox/auto-refresh";

export const metadata: Metadata = { title: "AI reel" };

const STAGES = [
  { s: "SCRIPTING", l: "Script" },
  { s: "IMAGES", l: "Images" },
  { s: "VOICE", l: "Voiceover" },
  { s: "RENDERING", l: "Render" },
  { s: "DONE", l: "Done" },
];
type Out = { title?: string; caption?: string; hashtags?: string; scenes?: Scene[]; mediaId?: string; notes?: string[] };
type Props = { params: Promise<{ id: string }> };

export default function ReelPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <Suspense
        fallback={
          <SkeletonRegion label="Loading reel…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <Reel {...props} />
      </Suspense>
    </div>
  );
}

async function Reel({ params }: Props) {
  const user = await requireUser();
  const { id } = await params;
  const job = await prisma.creativeJob.findFirst({ where: { id, userId: user.id } });
  if (!job) notFound();
  const out = (job.output as Out | null) ?? {};
  const running = job.status !== "DONE" && job.status !== "FAILED";
  const idx = STAGES.findIndex((x) => x.s === job.status);
  const caption = [out.caption, out.hashtags].filter(Boolean).join("\n\n");

  return (
    <>
      {running && <AutoRefresh everyMs={3000} href={`/dashboard/create/reel/${job.id}`} />}
      <PageHeader
        title={out.title || job.title}
        actions={
          <Link href="/dashboard/create" className={btn.secondary}>
            ← Create with AI
          </Link>
        }
      />
      <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <ol className="flex flex-wrap items-center gap-1 text-[12px]">
          {STAGES.map((st, i) => {
            const done = job.status === "DONE" || (idx > i && job.status !== "FAILED");
            const cur = idx === i && running;
            return (
              <li key={st.s} className="flex items-center gap-1">
                <span
                  className={`grid h-5 w-5 place-items-center rounded-full text-[10px] font-bold ${done ? "bg-emerald-500 text-white" : cur ? "animate-pulse bg-indigo-600 text-white" : "bg-slate-200 text-slate-500"}`}
                >
                  {done ? "✓" : i + 1}
                </span>
                <span className={cur ? "font-semibold text-slate-900" : "text-slate-500"}>{st.l}</span>
                {i < STAGES.length - 1 && <span className="mx-1 text-slate-300">→</span>}
              </li>
            );
          })}
        </ol>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full rounded-full ${job.status === "FAILED" ? "bg-red-500" : "bg-indigo-500"}`} style={{ width: `${job.progress}%` }} />
        </div>
        <p className={`mt-2 text-[12px] ${job.status === "FAILED" ? "text-red-600" : "text-slate-600"}`}>{job.status === "FAILED" ? job.error : job.message}</p>
        {out.notes?.length ? <p className="mt-1 text-[11px] text-amber-700">{out.notes.join(" · ")}</p> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
        <div className="space-y-2">
          <div className="aspect-[9/16] overflow-hidden rounded-xl bg-black ring-1 ring-slate-200">
            {out.mediaId ? (
              <video src={`/api/media/${out.mediaId}`} controls preload="metadata" className="h-full w-full object-contain" />
            ) : (
              <div className="grid h-full place-items-center text-[12px] text-slate-400">{running ? "Making your reel…" : "No video"}</div>
            )}
          </div>
          {out.mediaId && (
            <div className="flex gap-1.5">
              <Link href={`/dashboard/social/compose?${new URLSearchParams({ media: out.mediaId, text: caption })}`} className={`${btn.primary} flex-1`}>
                Post as reel
              </Link>
              <a href={`/api/media/${out.mediaId}`} download className={btn.secondary}>
                Download
              </a>
            </div>
          )}
        </div>
        <div className="space-y-3">
          {caption && (
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <p className="mb-1 text-[12px] font-semibold text-slate-800">Caption</p>
              <p className="whitespace-pre-wrap text-[13px] text-slate-700">{caption}</p>
            </div>
          )}
          {out.scenes?.length ? (
            <div className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
              <p className="mb-2 text-[12px] font-semibold text-slate-800">Script</p>
              <ol className="space-y-2 text-[13px]">
                {out.scenes.map((sc, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-indigo-100 text-[10px] font-bold text-indigo-700">{i + 1}</span>
                    <div>
                      <p className="text-slate-800">{sc.narration}</p>
                      <p className="text-[11px] text-slate-500">🎨 {sc.visual}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
