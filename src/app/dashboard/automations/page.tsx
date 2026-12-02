import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { deleteAutomation, toggleAutomation } from "@/app/actions/automation";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState, PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { TEMPLATES, describeTrigger, stepLabel, type Step, type Trigger } from "@/lib/automation/types";
import { RunBadge, RunNowButton } from "./ui";

export const metadata: Metadata = { title: "Automations" };

export default function AutomationsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Automations"
        description="Workflows that run on a schedule, on events or from other apps: write with AI, share RSS posts, publish, and notify Slack, Discord, Telegram or any webhook."
        actions={
          <>
            <Link href="/dashboard/automations/connectors" className={btn.secondary}>
              Connectors
            </Link>
            <Link href="/dashboard/automations/new" className={btn.primary}>
              + New automation
            </Link>
          </>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading automations…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <List />
      </Suspense>
    </div>
  );
}

async function List() {
  const user = await requireUser();
  const [automations, recentRuns] = await Promise.all([
    prisma.automation.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, include: { _count: { select: { runs: true } } } }),
    prisma.automationRun.findMany({
      where: { userId: user.id },
      orderBy: { startedAt: "desc" },
      take: 6,
      include: { automation: { select: { name: true } } },
    }),
  ]);

  return (
    <div className="space-y-5">
      {automations.length === 0 ? (
        <EmptyState
          title="No automations yet"
          action={
            <Link href="/dashboard/automations/new" className={btn.primary}>
              Create your first automation
            </Link>
          }
        >
          Start from a template below, or build your own: pick when it runs, then add steps.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2 font-semibold">Automation</th>
                <th className="hidden px-4 py-2 font-semibold md:table-cell">Steps</th>
                <th className="px-4 py-2 font-semibold">Last run</th>
                <th className="hidden px-4 py-2 font-semibold lg:table-cell">Next run</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {automations.map((a) => {
                const steps = a.steps as Step[];
                return (
                  <tr key={a.id} className={a.enabled ? "" : "bg-slate-50/60 text-slate-500"}>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <form action={toggleAutomation}>
                          <input type="hidden" name="id" value={a.id} />
                          <button
                            title={a.enabled ? "On: click to turn off" : "Off: click to turn on"}
                            className={`relative h-4 w-7 rounded-full transition ${a.enabled ? "bg-emerald-500" : "bg-slate-300"}`}
                          >
                            <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition ${a.enabled ? "left-3.5" : "left-0.5"}`} />
                          </button>
                        </form>
                        <Link href={`/dashboard/automations/${a.id}`} className="font-medium text-slate-900 hover:text-indigo-700">
                          {a.name}
                        </Link>
                      </div>
                      <p className="mt-0.5 pl-9 text-[11px] text-slate-500">{describeTrigger(a.trigger as Trigger)}</p>
                    </td>
                    <td className="hidden px-4 py-2.5 md:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {steps.map((s, i) => (
                          <span key={i} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                            {stepLabel(s.type)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <RunBadge status={a.lastStatus} />
                      {a.lastRunAt && <p className="mt-0.5 text-[11px] text-slate-400">{fmtDateTime.format(a.lastRunAt)}</p>}
                    </td>
                    <td className="hidden px-4 py-2.5 text-[12px] text-slate-500 lg:table-cell">
                      {a.enabled && a.nextRunAt ? fmtDateTime.format(a.nextRunAt) : "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center justify-end gap-1">
                        <RunNowButton id={a.id} />
                        <Link href={`/dashboard/automations/runs?automation=${a.id}`} className={btn.ghost}>
                          Runs ({a._count.runs})
                        </Link>
                        <Link href={`/dashboard/automations/${a.id}`} className={btn.ghost}>
                          Edit
                        </Link>
                        <form action={deleteAutomation}>
                          <input type="hidden" name="id" value={a.id} />
                          <ConfirmButton className={btn.danger} confirm={`Delete “${a.name}” and its run history?`}>
                            Delete
                          </ConfirmButton>
                        </form>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-slate-900">Start from a template</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {TEMPLATES.map((t) => (
            <Link
              key={t.key}
              href={`/dashboard/automations/new?template=${t.key}`}
              className="group flex flex-col rounded-xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200 transition hover:ring-indigo-300"
            >
              <span className="text-[13px] font-semibold text-slate-900 group-hover:text-indigo-700">{t.name}</span>
              <span className="mt-1 flex-1 text-[12px] text-slate-500">{t.description}</span>
              <span className="mt-2 text-[11px] text-slate-400">{describeTrigger(t.trigger)}</span>
            </Link>
          ))}
        </div>
      </section>

      {recentRuns.length > 0 && (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent runs</h2>
            <Link href="/dashboard/automations/runs" className="text-[12px] font-medium text-indigo-600 hover:underline">
              All runs →
            </Link>
          </div>
          <ul className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            {recentRuns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px]">
                <RunBadge status={r.status} />
                <span className="font-medium text-slate-800">{r.automation.name}</span>
                <span className="text-[11px] text-slate-400">{r.trigger}</span>
                {r.error && <span className="min-w-0 flex-1 truncate text-[12px] text-slate-500">{r.error}</span>}
                <span className="ml-auto text-[11px] text-slate-400">{fmtDateTime.format(r.startedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
