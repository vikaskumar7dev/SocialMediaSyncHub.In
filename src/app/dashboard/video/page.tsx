import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { serializeMedia } from "@/lib/media";
import { imageAvailable } from "@/lib/ai-media";
import { aiConfigured } from "@/lib/ai";
import { defaultVoiceLabel, scriptModelOptions, stockAvailable, videoModelOptions } from "@/lib/video/providers";
import { deleteVideoJob } from "@/app/actions/video";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { AutoRefresh } from "../social/inbox/auto-refresh";
import { VideoWizard, type MyPreset } from "./wizard";
import { AudioTools, VideoEditor } from "./tools";
import { PresetsManager } from "./presets";
import { SeriesCreator } from "./series";

export const metadata: Metadata = { title: "Video Studio" };

type Props = { searchParams: Promise<{ tab?: string }> };
const TABS = [
  { id: "create", label: "🎬 Create video" },
  { id: "series", label: "📚 Story series" },
  { id: "edit", label: "✂️ Video editor" },
  { id: "audio", label: "🎧 Audio tools" },
  { id: "presets", label: "🧩 Templates, themes & skills" },
];

export default function VideoStudioPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Video Studio"
        description="Make videos with AI: script with Claude, Gemini or any model; visuals from motion graphics, stock footage, AI images or AI video models; voiceover, music, effects and captions."
        actions={
          <Link href="/dashboard/ai" className={btn.secondary}>
            Connect models &amp; keys
          </Link>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading the studio…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <Studio {...props} />
      </Suspense>
    </div>
  );
}

async function Studio({ searchParams }: Props) {
  const user = await requireUser();
  const wanted = (await searchParams).tab;
  const tab = TABS.find((t) => t.id === wanted)?.id ?? "create";
  const [presets, media, audioFiles, jobs, keys, videoModels, scriptModels, hasStock, hasImage, voice] = await Promise.all([
    prisma.videoPreset.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } }),
    prisma.media.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 60 }),
    prisma.media.findMany({ where: { userId: user.id, mime: { startsWith: "audio/" } }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.creativeJob.findMany({
      where: { userId: user.id, type: { in: ["video", "vedit", "audio", "series", "tref"] } },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.aiProviderKey.findMany({ where: { userId: user.id }, select: { provider: true, models: true } }),
    videoModelOptions(user.id),
    scriptModelOptions(user.id),
    stockAvailable(user.id),
    imageAvailable(user.id),
    defaultVoiceLabel(user.id),
  ]);
  const has = (p: string) => keys.some((k) => k.provider === p);
  const hasModel = (p: string, re: RegExp) => keys.some((k) => k.provider === p && ((k.models as string[] | null) ?? []).some((m) => re.test(m)));
  const connectors = [
    { name: "AI Gateway (video & text models)", ok: aiConfigured(), hint: "Built in" },
    { name: "Claude (Anthropic)", ok: has("anthropic"), hint: "Script writing" },
    { name: "Google Gemini / Veo", ok: has("google"), hint: hasModel("google", /^veo/) ? "Veo video ready" : "Script, images, voice" },
    { name: "OpenAI (GPT, images, Sora)", ok: has("openai"), hint: hasModel("openai", /^sora/) ? "Sora video ready" : "Script, images, voice" },
    { name: "fal.ai", ok: has("fal"), hint: "Kling, Wan, LTX…" },
    { name: "ElevenLabs", ok: has("elevenlabs"), hint: "Voices & sound effects" },
    { name: "Pexels", ok: has("pexels"), hint: "Free stock video & photos" },
    { name: "Pixabay", ok: has("pixabay"), hint: "Free video, photos & illustrations" },
    { name: "Unsplash", ok: has("unsplash") || !!process.env.UNSPLASH_ACCESS_KEY, hint: has("unsplash") ? "Free stock photos" : "Built in · free stock photos" },
    { name: "Openverse", ok: true, hint: "Built in · openly licensed images" },
    { name: "Groq / OpenAI Whisper", ok: has("groq") || has("openai"), hint: "Auto-captions" },
  ];
  const mine: MyPreset[] = presets.map((p) => ({ id: p.id, kind: p.kind as MyPreset["kind"], name: p.name, data: p.data as Record<string, unknown> }));
  const library = media.map(serializeMedia);
  const running = jobs.some((j) => j.status !== "DONE" && j.status !== "FAILED");

  return (
    <>
      {running && <AutoRefresh everyMs={5000} href={`/dashboard/video?tab=${tab}`} />}
      <details className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
        <summary className="cursor-pointer text-[12px] font-semibold text-slate-700">
          Connectors: {connectors.filter((c) => c.ok).length}/{connectors.length} connected
        </summary>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {connectors.map((c) => (
            <div key={c.name} className="flex items-center gap-2 rounded-lg px-2 py-1 text-[12px] ring-1 ring-slate-100">
              <span className={`h-2 w-2 rounded-full ${c.ok ? "bg-emerald-500" : "bg-slate-300"}`} />
              <span className="font-medium text-slate-800">{c.name}</span>
              <span className="ml-auto text-[11px] text-slate-500">{c.ok ? c.hint : "Not connected"}</span>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          Add keys under{" "}
          <Link href="/dashboard/ai" className="text-indigo-600 hover:underline">
            AI → Models &amp; keys
          </Link>
          . Motion graphics, generated music, the free voice and every effect work without any key.
        </p>
      </details>

      <nav className="flex flex-wrap gap-1.5" aria-label="Studio sections">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={`/dashboard/video?tab=${t.id}`}
            className={`rounded-full px-3 py-1.5 text-[13px] font-medium ring-1 ${tab === t.id ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          {tab === "create" && (
            <VideoWizard
              presets={mine}
              library={library}
              videoModels={videoModels}
              scriptModels={scriptModels}
              hasStock={hasStock}
              hasImage={hasImage}
              defaultVoice={voice}
            />
          )}
          {tab === "series" && <SeriesCreator audio={audioFiles.map(serializeMedia)} scriptModels={scriptModels} />}
          {tab === "edit" && <VideoEditor library={library.filter((m) => m.kind === "VIDEO")} />}
          {tab === "audio" && <AudioTools library={library.filter((m) => m.kind === "VIDEO")} defaultVoice={voice} hasSfx={has("elevenlabs")} />}
          {tab === "presets" && (
            <PresetsManager
              presets={mine}
              videos={library.filter((m) => m.kind === "VIDEO" && !m.mime.startsWith("audio/"))}
              refJobs={jobs
                .filter((j) => j.type === "tref")
                .map((j) => {
                  const o = (j.output as { model?: string; notes?: string[] } | null) ?? {};
                  return { id: j.id, status: j.status, message: j.message, error: j.error, model: o.model, notes: o.notes };
                })}
            />
          )}
        </div>
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-900">Recent</h2>
          {jobs.length === 0 ? (
            <p className="rounded-xl bg-white p-4 text-[12px] text-slate-500 shadow-sm ring-1 ring-slate-200">Nothing made yet.</p>
          ) : (
            <ul className="space-y-2">
              {jobs.map((j) => {
                const out = (j.output as { mediaId?: string } | null) ?? {};
                const live = j.status !== "DONE" && j.status !== "FAILED";
                return (
                  <li key={j.id} className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                    <div className="flex items-start gap-2">
                      <span className="text-base">
                        {j.type === "video" ? "🎬" : j.type === "series" ? "📚" : j.type === "tref" ? "🧬" : j.type === "vedit" ? "✂️" : "🎧"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={j.type === "tref" ? "/dashboard/video?tab=presets" : `/dashboard/video/${j.id}`}
                          className="line-clamp-2 text-[13px] font-medium text-slate-900 hover:text-indigo-700"
                        >
                          {j.title}
                        </Link>
                        <p className={`text-[11px] ${j.status === "FAILED" ? "text-red-600" : "text-slate-500"}`}>
                          {j.status === "FAILED" ? "Failed" : live ? `${j.message ?? "Queued"} · ${j.progress}%` : "Ready"} · {fmtDateTime.format(j.createdAt)}
                        </p>
                        {live && (
                          <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${j.progress}%` }} />
                          </div>
                        )}
                      </div>
                      <form action={deleteVideoJob}>
                        <input type="hidden" name="id" value={j.id} />
                        <ConfirmButton confirm="Remove this from the list? The video stays in your media library." className={btn.danger}>
                          ✕
                        </ConfirmButton>
                      </form>
                    </div>
                    {out.mediaId && (
                      <video src={`/api/media/${out.mediaId}`} controls preload="metadata" className="mt-2 max-h-56 w-full rounded-lg bg-black" />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
