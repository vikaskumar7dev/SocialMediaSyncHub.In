import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { getOwnedAccount, recordAccountError, type OwnedAccount } from "@/lib/meta/accounts";
import { getAudienceReport, type Breakdown } from "@/lib/meta/audience";
import { errorMessage } from "@/lib/meta/graph";
import { Alert } from "@/components/form";
import { Card, fmtNum } from "@/components/social";
import { AccountHeader } from "../account-header";
import { BestTimeHeatmap } from "../best-time";

import { ChartSkeleton, SkeletonRegion, StatCardsSkeleton } from "@/components/skeleton";
export const metadata: Metadata = { title: "Audience" };

type Props = PageProps<"/dashboard/social/accounts/[id]/audience">;

export default function AudiencePage({ params }: Props) {
  return (
    <div className="w-full space-y-4">
      <Link href="/dashboard/social" className="text-sm font-medium text-slate-500 hover:text-slate-800">
        ← All accounts
      </Link>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading audience…">
            <div className="space-y-4">
              <StatCardsSkeleton />
              <ChartSkeleton />
            </div>
          </SkeletonRegion>
        }
      >
        <AudienceView params={params} />
      </Suspense>
    </div>
  );
}

async function AudienceView({ params }: Pick<Props, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const acc = await getOwnedAccount(user.id, id);
  if (!acc) notFound();
  return (
    <AccountHeader acc={acc}>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading best times…">
            <ChartSkeleton />
          </SkeletonRegion>
        }
      >
        <Audience acc={acc} />
      </Suspense>
    </AccountHeader>
  );
}

const TITLES: Record<Breakdown["key"], string> = {
  age: "Age",
  gender: "Gender",
  country: "Top countries",
  city: "Top cities",
};

function regionName(code: string) {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

async function Audience({ acc }: { acc: OwnedAccount }) {
  let report;
  try {
    report = await getAudienceReport(acc);
  } catch (e) {
    await recordAccountError(acc.id, e);
    return <Alert>Couldn&apos;t load audience data from Meta: {errorMessage(e)}</Alert>;
  }

  return (
    <div className="space-y-4">
      <Card title="Best time to post">
        <div className="p-5">{report.postsError ? <Alert>Couldn&apos;t load posts: {report.postsError}</Alert> : <BestTimeHeatmap posts={report.posts} />}</div>
      </Card>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">Follower demographics</h2>
        {report.demographicsNote && <p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600 ring-1 ring-slate-200">{report.demographicsNote}</p>}
        {report.demographics.length > 0 && (
          <div className="grid gap-4 md:grid-cols-2">
            {report.demographics.map((b) => {
              // Cities/countries are only the top rows, so show them as a share of all followers.
              const listed = b.rows.reduce((a, r) => a + r.value, 0);
              const total = (b.key === "city" || b.key === "country" ? Math.max(acc.followers ?? 0, listed) : listed) || 1;
              const max = Math.max(...b.rows.map((r) => r.value), 1);
              return (
                <Card key={b.key} title={TITLES[b.key]}>
                  <ul className="space-y-2 p-4">
                    {b.rows.map((r) => (
                      <li key={r.label} className="flex items-center gap-2 text-sm">
                        <span className="w-32 shrink-0 truncate text-slate-700" title={r.label}>
                          {b.key === "country" ? regionName(r.label) : r.label}
                        </span>
                        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full rounded-full bg-indigo-500" style={{ width: `${(r.value / max) * 100}%` }} />
                        </div>
                        <span className="w-20 text-right tabular-nums text-slate-600">
                          {fmtNum.format(r.value)} <span className="text-xs text-slate-400">{Math.round((r.value / total) * 100)}%</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        )}
        {acc.platform === "INSTAGRAM" && report.demographics.length > 0 && (
          <p className="text-xs text-slate-400">Followers over the last 30 days. Instagram returns only the top 45 values per breakdown.</p>
        )}
      </section>
    </div>
  );
}
