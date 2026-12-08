import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { deleteAiKey } from "@/app/actions/ai";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, btn, fmtDate } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { describeModelRef, providerLabel } from "@/lib/ai-catalog";
import { AddKeyForm, Playground, PreferencesForm, RefreshModelsButton, type KeyInfo } from "./ai-settings";

export const metadata: Metadata = { title: "AI models" };

export default function AiPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="AI models & keys"
        description="Use your own OpenAI, Claude, Gemini, Groq, OpenRouter (and more) keys, pick the best model for each job, and teach the AI your brand voice."
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading AI settings…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <Settings />
      </Suspense>
    </div>
  );
}

async function Settings() {
  const user = await requireUser();
  const [rows, pref] = await Promise.all([
    prisma.aiProviderKey.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } }),
    prisma.aiPreference.findUnique({ where: { userId: user.id } }),
  ]);
  const keys: KeyInfo[] = rows.map((k) => ({ id: k.id, name: k.name, provider: k.provider, models: (k.models as string[] | null) ?? [] }));
  const using = (id: string) =>
    [
      ["Writing", pref?.writingModel],
      ["Replies", pref?.replyModel],
      ["Clips", pref?.clipModel],
    ]
      .filter(([, ref]) => ref?.startsWith(`key:${id}:`))
      .map(([t]) => t);

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="space-y-4">
        <PreferencesForm
          keys={keys}
          initial={{
            writingModel: pref?.writingModel ?? "builtin",
            replyModel: pref?.replyModel ?? "builtin",
            clipModel: pref?.clipModel ?? "builtin",
            creativity: pref?.creativity ?? "balanced",
            brandVoice: pref?.brandVoice ?? "",
            imageModel: pref?.imageModel ?? "",
            voiceModel: pref?.voiceModel ?? "",
            voiceName: pref?.voiceName ?? "",
          }}
        />
        <Playground keys={keys} />
      </div>

      <div className="space-y-4">
        <AddKeyForm />
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Connected providers</h2>
          {rows.length === 0 ? (
            <p className="text-[12px] text-slate-500">None yet. AI features use the built-in free models until you connect one.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {rows.map((k) => {
                const tasks = using(k.id);
                return (
                  <li key={k.id} className="py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-slate-900">{k.name}</span>
                      <span className="text-[11px] text-slate-500">{providerLabel(k.provider)}</span>
                      <span className="ml-auto font-mono text-[11px] text-slate-400">{k.hint}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {((k.models as string[] | null) ?? []).length} models · added {fmtDate.format(k.createdAt)}
                      {tasks.length ? ` · used for ${tasks.join(", ")}` : ""}
                    </p>
                    {k.lastError && <p className="text-[11px] text-red-600">{k.lastError}</p>}
                    <div className="mt-1 flex items-center gap-1">
                      <RefreshModelsButton id={k.id} />
                      <form action={deleteAiKey}>
                        <input type="hidden" name="id" value={k.id} />
                        <ConfirmButton className={btn.danger} confirm={`Remove ${k.name}? Jobs using it go back to the built-in model.`}>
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
        <section className="rounded-xl bg-white p-4 text-[12px] text-slate-600 shadow-sm ring-1 ring-slate-200">
          <p className="font-semibold text-slate-800">Currently used</p>
          <ul className="mt-1 space-y-0.5">
            <li>Writing: {describeModelRef(pref?.writingModel, rows)}</li>
            <li>Replies: {describeModelRef(pref?.replyModel, rows)}</li>
            <li>Clips: {describeModelRef(pref?.clipModel, rows)}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}
