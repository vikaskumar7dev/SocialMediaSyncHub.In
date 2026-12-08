import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { serializeMedia } from "@/lib/media";
import { deleteClipJob } from "@/app/actions/clips";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import type { Clip } from "@/lib/clips/types";
import { AutoRefresh } from "../social/inbox/auto-refresh";
import { ClipForm } from "./clip-form";
import { youtubeProxyConfigured } from "@/lib/clips/engine";
import { youtubeCookiesInfo } from "@/lib/clips/cookies";
import { YoutubeCookies } from "./youtube-cookies";
import { SourcesBrowser } from "./sources-browser";

export const metadata: Metadata = { title: "Clips" };

export default function ClipsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Clips"
        description="Turn a long video into short, captioned clips for Reels, Shorts and TikTok. AI picks the best moments; you post them in one click."
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading clips…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <Clips />
      </Suspense>
    </div>
  );
}

async function Clips() {
  const user = await requireUser();
  const [jobs, recent, transcribers, channels, ytCookies] = await Promise.all([
    prisma.clipJob.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.media.findMany({ where: { userId: user.id, kind: "VIDEO" }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.aiProviderKey.count({ where: { userId: user.id, provider: { in: ["groq", "openai"] } } }),
    prisma.streamChannel.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, platform: true, name: true, pictureUrl: true },
    }),
    youtubeCookiesInfo(user.id),
  ]);
  const active = jobs.some((j) => j.status !== "DONE" && j.status !== "FAILED");

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      {active && <AutoRefresh everyMs={4000} href="/dashboard/clips" />}
      <div className="space-y-4">
        <ClipForm recent={recent.map(serializeMedia)} hasTranscriber={transcribers > 0} youtubeProxy={youtubeProxyConfigured()} youtubeSignedIn={!!ytCookies} />
        <YoutubeCookies info={ytCookies} proxy={youtubeProxyConfigured()} />
        <SourcesBrowser channels={channels} />
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Your videos</h2>
        {jobs.length === 0 ? (
          <p className="rounded-xl bg-white p-4 text-[12px] text-slate-500 shadow-sm ring-1 ring-slate-200">Nothing clipped yet.</p>
        ) : (
          <ul className="space-y-2">
            {jobs.map((j) => {
              const made = ((j.clips as Clip[] | null) ?? []).filter((c) => c.mediaId).length;
              const running = j.status !== "DONE" && j.status !== "FAILED";
              return (
                <li key={j.id} className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                  <div className="flex items-center gap-2">
                    <Link href={`/dashboard/clips/${j.id}`} className="min-w-0 flex-1 truncate text-[13px] font-semibold text-slate-900 hover:text-indigo-700">
                      {j.title}
                    </Link>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                        j.status === "DONE"
                          ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                          : j.status === "FAILED"
                            ? "bg-red-50 text-red-700 ring-red-200"
                            : "bg-blue-50 text-blue-700 ring-blue-200"
                      }`}
                    >
                      {j.status === "DONE" ? `${made} clips` : j.status === "FAILED" ? "Failed" : `${j.progress}%`}
                    </span>
                  </div>
                  {running && (
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${j.progress}%` }} />
                    </div>
                  )}
                  <p className="mt-1 truncate text-[11px] text-slate-500">{j.status === "FAILED" ? j.error : j.message}</p>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    {fmtDateTime.format(j.createdAt)}
                    <form action={deleteClipJob}>
                      <input type="hidden" name="id" value={j.id} />
                      <ConfirmButton className={btn.danger} confirm="Remove this job from the list? Clips already saved stay in your media library.">
                        Remove
                      </ConfirmButton>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
