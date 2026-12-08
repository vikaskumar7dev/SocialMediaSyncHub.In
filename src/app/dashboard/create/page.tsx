import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { imageAvailable } from "@/lib/ai-media";
import { deleteCreativeJob } from "@/app/actions/create";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { AutoRefresh } from "../social/inbox/auto-refresh";
import { PostCreator, ReelCreator } from "./create-forms";

export const metadata: Metadata = { title: "Create with AI" };

export default function CreatePage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Create with AI"
        description="Generate complete posts and reels with your AI models and brand voice, then publish or schedule them from the composer."
        actions={
          <Link href="/dashboard/ai" className={btn.secondary}>
            AI models &amp; keys
          </Link>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <Create />
      </Suspense>
    </div>
  );
}

async function Create() {
  const user = await requireUser();
  const [imageReady, pref, reels] = await Promise.all([
    imageAvailable(user.id),
    prisma.aiPreference.findUnique({ where: { userId: user.id } }),
    prisma.creativeJob.findMany({ where: { userId: user.id, type: "reel" }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  const voice = !pref?.voiceModel
    ? "none (captions only)"
    : pref.voiceModel === "espeak"
      ? "free robotic voice"
      : `${pref.voiceModel.split(":").slice(2).join(":")}${pref.voiceName ? ` (${pref.voiceName})` : ""}`;
  const active = reels.some((r) => r.status !== "DONE" && r.status !== "FAILED");

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {active && <AutoRefresh everyMs={4000} href="/dashboard/create" />}
      <PostCreator imageReady={imageReady} />
      <div className="space-y-4">
        <ReelCreator imageReady={imageReady} voice={voice} />
        {reels.length > 0 && (
          <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Your reels</h2>
            <ul className="divide-y divide-slate-100">
              {reels.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-2 text-[13px]">
                  <Link href={`/dashboard/create/reel/${r.id}`} className="min-w-0 flex-1 truncate font-medium text-slate-900 hover:text-indigo-700">
                    {r.title}
                  </Link>
                  <span className={`text-[11px] ${r.status === "FAILED" ? "text-red-600" : r.status === "DONE" ? "text-emerald-700" : "text-blue-700"}`}>
                    {r.status === "DONE" ? "Ready" : r.status === "FAILED" ? "Failed" : `${r.progress}%`}
                  </span>
                  <span className="hidden text-[11px] text-slate-400 sm:inline">{fmtDateTime.format(r.createdAt)}</span>
                  <form action={deleteCreativeJob}>
                    <input type="hidden" name="id" value={r.id} />
                    <ConfirmButton className={btn.danger} confirm="Remove this reel from the list? A finished video stays in your media library.">
                      ✕
                    </ConfirmButton>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
