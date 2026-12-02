import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { EmptyState, PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import type { LogEntry } from "@/lib/automation/engine";
import { stepLabel, type StepType } from "@/lib/automation/types";
import { AutoRefresh } from "../../social/inbox/auto-refresh";
import { RunBadge } from "../ui";

export const metadata: Metadata = { title: "Run history" };

type Props = { searchParams: Promise<{ automation?: string; status?: string }> };

const STATUS_ICON: Record<LogEntry["status"], string> = { ok: "✓", skipped: "⏭", failed: "✕", waiting: "…" };
const STATUS_COLOR: Record<LogEntry["status"], string> = {
  ok: "text-emerald-600",
  skipped: "text-amber-600",
  failed: "text-red-600",
  waiting: "text-slate-400",
};

export default function RunsPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Run history"
        description="Every automation run with a step-by-step log."
        actions={
          <Link href="/dashboard/automations" className={btn.secondary}>
            ← Automations
          </Link>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading runs…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <Runs {...props} />
      </Suspense>
    </div>
  );
}

async function Runs({ searchParams }: Props) {
  const user = await requireUser();
  const sp = await searchParams;
  const status = ["RUNNING", "SUCCEEDED", "FAILED", "SKIPPED"].includes(sp.status ?? "") ? (sp.status as "FAILED") : undefined;
  const [runs, automations] = await Promise.all([
    prisma.automationRun.findMany({
      where: { userId: user.id, ...(sp.automation ? { automationId: sp.automation } : {}), ...(status ? { status } : {}) },
      orderBy: { startedAt: "desc" },
      take: 50,
      include: { automation: { select: { id: true, name: true } } },
    }),
    prisma.automation.findMany({ where: { userId: user.id }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const running = runs.some((r) => r.status === "RUNNING" || r.status === "QUEUED");
  const q = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ automation: sp.automation, status: sp.status, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/dashboard/automations/runs${p.size ? `?${p}` : ""}`;
  };

  return (
    <div className="space-y-3">
      {running && <AutoRefresh everyMs={4000} href={q({})} />}
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        {[undefined, "SUCCEEDED", "FAILED", "SKIPPED", "RUNNING"].map((s) => (
          <Link
            key={s ?? "all"}
            href={q({ status: s })}
            className={`rounded-full px-2.5 py-1 font-medium ring-1 ${sp.status === s || (!sp.status && !s) ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
          >
            {s ? s.charAt(0) + s.slice(1).toLowerCase() : "All"}
          </Link>
        ))}
        {automations.length > 1 && (
          <span className="ml-auto flex flex-wrap gap-1">
            <Link
              href={q({ automation: undefined })}
              className={`rounded px-2 py-1 ${!sp.automation ? "font-semibold text-slate-900" : "text-slate-500 hover:text-slate-800"}`}
            >
              All automations
            </Link>
            {automations.map((a) => (
              <Link
                key={a.id}
                href={q({ automation: a.id })}
                className={`rounded px-2 py-1 ${sp.automation === a.id ? "font-semibold text-slate-900" : "text-slate-500 hover:text-slate-800"}`}
              >
                {a.name}
              </Link>
            ))}
          </span>
        )}
      </div>

      {runs.length === 0 ? (
        <EmptyState title="No runs yet">Runs appear here when an automation starts: on its schedule, an event, its webhook, or “Run now”.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {runs.map((r) => {
            const log = (r.log as LogEntry[] | null) ?? [];
            const secs = r.finishedAt ? Math.max(0, Math.round((r.finishedAt.getTime() - r.startedAt.getTime()) / 1000)) : null;
            return (
              <li key={r.id} className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
                <details open={r.status === "FAILED" || r.status === "RUNNING"}>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-2.5 text-[13px]">
                    <RunBadge status={r.status} />
                    <Link href={`/dashboard/automations/${r.automation.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                      {r.automation.name}
                    </Link>
                    <span className="rounded bg-slate-100 px-1.5 text-[11px] text-slate-500">{r.trigger}</span>
                    {r.error && <span className="min-w-0 flex-1 truncate text-[12px] text-slate-500">{r.error}</span>}
                    <span className="ml-auto text-[11px] text-slate-400">
                      {fmtDateTime.format(r.startedAt)}
                      {secs !== null && ` · ${secs < 60 ? `${secs}s` : `${Math.round(secs / 60)}m`}`}
                    </span>
                  </summary>
                  <ol className="space-y-1.5 border-t border-slate-100 px-4 py-2.5">
                    {log.length === 0 && <li className="text-[12px] text-slate-400">{r.status === "QUEUED" ? "Waiting to start…" : "No steps ran."}</li>}
                    {log.map((e) => (
                      <li key={e.stepId} className="text-[12px]">
                        <div className="flex gap-2">
                          <span className={`w-4 font-bold ${STATUS_COLOR[e.status]}`}>{STATUS_ICON[e.status]}</span>
                          <span className="w-32 shrink-0 font-medium text-slate-700">{stepLabel(e.type as StepType)}</span>
                          <span className="min-w-0 flex-1 break-words text-slate-600">{e.message}</span>
                        </div>
                        {typeof e.output?.text === "string" && (
                          <p className="mt-1 ml-6 whitespace-pre-wrap rounded-md bg-slate-50 p-2 text-[12px] text-slate-700 ring-1 ring-slate-100">
                            {e.output.text}
                          </p>
                        )}
                        {Array.isArray(e.output?.links) && e.output.links.length > 0 && (
                          <p className="mt-1 ml-6 space-x-2">
                            {(e.output.links as string[]).map((l) =>
                              l.startsWith("http") ? (
                                <a key={l} href={l} target="_blank" rel="noreferrer" className="text-indigo-600 underline">
                                  View post ↗
                                </a>
                              ) : (
                                <span key={l}>{l}</span>
                              ),
                            )}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
