import { Suspense } from "react";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { PageHeader } from "@/components/social";
import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
import { TEMPLATES, type Step } from "@/lib/automation/types";
import { AutomationBuilder, type BuilderValue } from "../builder";
import { builderData } from "../data";

export const metadata: Metadata = { title: "New automation" };

export default function NewAutomationPage({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  return (
    <div className="w-full space-y-4">
      <PageHeader title="New automation" description="Choose when it runs, then add the steps it should do." />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading builder…">
            <CardGridSkeleton count={2} />
          </SkeletonRegion>
        }
      >
        <New searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function New({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  const user = await requireUser();
  const { template } = await searchParams;
  const t = TEMPLATES.find((x) => x.key === template);
  const { accounts, connectors } = await builderData(user.id);

  const initial: BuilderValue = t
    ? {
        name: t.name,
        enabled: true,
        trigger: t.trigger,
        // Templates leave accounts/connectors empty; pre-fill the obvious choice when there's only one.
        steps: t.steps.map((s, i) => {
          const step = { ...s, id: `s${i + 1}` } as Step;
          if (step.type === "connector.send" && connectors.length === 1) step.config = { ...step.config, connectorId: connectors[0].id };
          return step;
        }),
      }
    : { name: "", enabled: true, trigger: { type: "schedule", schedule: { kind: "daily", time: "09:00" }, timezone: "Asia/Kolkata" }, steps: [] };

  return <AutomationBuilder initial={initial} accounts={accounts} connectors={connectors} />;
}
