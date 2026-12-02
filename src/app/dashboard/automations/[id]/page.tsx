import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { regenerateHookToken } from "@/app/actions/automation";
import { Alert } from "@/components/form";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import type { Step, Trigger } from "@/lib/automation/types";
import { AutomationBuilder } from "../builder";
import { builderData, hookUrl } from "../data";
import { CopyField, RunBadge, RunNowButton } from "../ui";

export const metadata: Metadata = { title: "Edit automation" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string }> };

export default function EditAutomationPage(props: Props) {
  return (
    <div className="w-full space-y-4">
      <Suspense
        fallback={
          <SkeletonRegion label="Loading automation…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <Edit {...props} />
      </Suspense>
    </div>
  );
}

async function Edit({ params, searchParams }: Props) {
  const user = await requireUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const a = await prisma.automation.findFirst({ where: { id, userId: user.id } });
  if (!a) notFound();
  const [{ accounts, connectors }, runs] = await Promise.all([
    builderData(user.id),
    prisma.automationRun.findMany({ where: { automationId: a.id }, orderBy: { startedAt: "desc" }, take: 5 }),
  ]);
  const trigger = a.trigger as Trigger;
  const url = a.hookToken ? hookUrl(a.hookToken) : null;

  return (
    <>
      <PageHeader
        title={a.name}
        description={a.enabled ? "On" : "Off: it won't run until you enable it."}
        actions={
          <>
            <RunNowButton id={a.id} />
            <Link href={`/dashboard/automations/runs?automation=${a.id}`} className={btn.secondary}>
              Run history
            </Link>
          </>
        }
      />
      {sp.saved && <Alert tone="success">Saved.</Alert>}

      {trigger.type === "webhook" && url && (
        <div className="space-y-2 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <p className="text-[13px] font-semibold text-slate-900">Webhook URL</p>
          <CopyField value={url} />
          <p className="text-[11px] text-slate-500">
            Keep it secret: anyone with this URL can start the automation. Example:{" "}
            <code className="rounded bg-slate-100 px-1">
              curl -X POST -H &quot;Content-Type: application/json&quot; -d &apos;{`{"text":"Hello"}`}&apos; {url.replace(/[^/]{10}$/, "…")}
            </code>
          </p>
          <form action={regenerateHookToken}>
            <input type="hidden" name="id" value={a.id} />
            <ConfirmButton className={btn.ghost} confirm="Create a new URL? The old one stops working immediately.">
              Generate a new URL
            </ConfirmButton>
          </form>
        </div>
      )}

      <AutomationBuilder
        initial={{ id: a.id, name: a.name, enabled: a.enabled, trigger, steps: a.steps as Step[] }}
        accounts={accounts}
        connectors={connectors}
        hookUrl={url}
      />

      {runs.length > 0 && (
        <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <h2 className="mb-2 text-sm font-semibold text-slate-900">Last runs</h2>
          <ul className="divide-y divide-slate-100 text-[13px]">
            {runs.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-1.5">
                <RunBadge status={r.status} />
                <span className="text-[11px] text-slate-400">{r.trigger}</span>
                {r.error && <span className="min-w-0 flex-1 truncate text-[12px] text-slate-500">{r.error}</span>}
                <span className="ml-auto text-[11px] text-slate-400">{fmtDateTime.format(r.startedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
