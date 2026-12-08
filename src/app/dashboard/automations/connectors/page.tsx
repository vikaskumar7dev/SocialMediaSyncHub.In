import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { deleteConnector } from "@/app/actions/automation";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState, PageHeader, btn, fmtDateTime } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { CONNECTOR_TYPES, type Step } from "@/lib/automation/types";
import { TestConnectorButton } from "../ui";
import { ConnectorForm } from "./connector-form";

export const metadata: Metadata = { title: "Connectors" };

const BADGE: Record<string, string> = {
  slack: "bg-[#4A154B] text-white",
  discord: "bg-[#5865F2] text-white",
  telegram: "bg-[#229ED9] text-white",
  google_chat: "bg-[#00AC47] text-white",
  webhook: "bg-slate-800 text-white",
};

export default function ConnectorsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Connectors"
        description="Free connections automations can send to: Slack, Discord, Telegram, Google Chat, and any webhook (Zapier, Make, n8n, IFTTT, your own server)."
        actions={
          <Link href="/dashboard/automations" className={btn.secondary}>
            ← Automations
          </Link>
        }
      />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Suspense
          fallback={
            <SkeletonRegion label="Loading connectors…">
              <CardGridSkeleton count={2} />
            </SkeletonRegion>
          }
        >
          <List />
        </Suspense>
        <div className="space-y-3">
          <ConnectorForm />
          <div className="rounded-xl bg-white p-4 text-[12px] text-slate-600 shadow-sm ring-1 ring-slate-200">
            <p className="font-semibold text-slate-800">Built in (no setup needed)</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-4">
              <li>
                <strong>Your social accounts</strong>: the “Create post” step publishes to any connected account.
              </li>
              <li>
                <strong>AI</strong>: the “AI: write text” step (free models via Vercel AI Gateway).
              </li>
              <li>
                <strong>RSS / Atom feeds</strong>: any blog, YouTube channel or news feed.
              </li>
              <li>
                <strong>Incoming webhooks</strong>: give an automation the Webhook trigger to start it from other apps.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

async function List() {
  const user = await requireUser();
  const [connectors, automations] = await Promise.all([
    prisma.connector.findMany({ where: { userId: user.id, type: { not: "yt_cookies" } }, orderBy: { createdAt: "desc" } }),
    prisma.automation.findMany({ where: { userId: user.id }, select: { name: true, steps: true } }),
  ]);
  if (!connectors.length) {
    return <EmptyState title="No connectors yet">Add one on the right. It takes a minute, and every option is free.</EmptyState>;
  }
  const usedBy = (id: string) =>
    automations.filter((a) => (a.steps as Step[]).some((s) => s.type === "connector.send" && s.config.connectorId === id)).map((a) => a.name);

  return (
    <ul className="space-y-2">
      {connectors.map((c) => {
        const used = usedBy(c.id);
        return (
          <li key={c.id} className="rounded-xl bg-white p-3.5 shadow-sm ring-1 ring-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${BADGE[c.type] ?? BADGE.webhook}`}>
                {CONNECTOR_TYPES.find((t) => t.type === c.type)?.label.split(" ")[0] ?? c.type}
              </span>
              <span className="text-[13px] font-semibold text-slate-900">{c.name}</span>
              <span className="font-mono text-[11px] text-slate-400">{c.hint}</span>
              <span className="ml-auto flex items-center gap-1">
                <TestConnectorButton id={c.id} />
                <form action={deleteConnector}>
                  <input type="hidden" name="id" value={c.id} />
                  <ConfirmButton
                    className={btn.danger}
                    confirm={
                      used.length
                        ? `“${c.name}” is used by: ${used.join(", ")}. Those steps will fail until you pick another connector. Delete it?`
                        : `Delete “${c.name}”?`
                    }
                  >
                    Delete
                  </ConfirmButton>
                </form>
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              {used.length ? `Used by ${used.join(", ")}` : "Not used by any automation yet"}
              {c.lastUsedAt && ` · last sent ${fmtDateTime.format(c.lastUsedAt)}`}
            </p>
            {c.lastError && <p className="mt-1 text-[11px] text-red-600">Last error: {c.lastError}</p>}
          </li>
        );
      })}
    </ul>
  );
}
