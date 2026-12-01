import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { getOwnedAccount, recordAccountError, type OwnedAccount } from "@/lib/meta/accounts";
import { getInsightReport } from "@/lib/meta/insights";
import { MetaApiError, errorMessage } from "@/lib/meta/graph";
import { AccountHeader } from "./account-header";
import { Alert } from "@/components/form";
import { Card, EmptyState, MiniBars, Stat, btn, fmtCompact, fmtDateTime, fmtNum } from "@/components/social";

import { ChartSkeleton, PostListSkeleton, SkeletonRegion, StatCardsSkeleton } from "@/components/skeleton";
export const metadata: Metadata = { title: "Account" };

type Props = PageProps<"/dashboard/social/accounts/[id]">;

export default function AccountPage({ params, searchParams }: Props) {
  return (
    <div className="w-full space-y-4">
      <Link href="/dashboard/social" className="text-sm font-medium text-slate-500 hover:text-slate-800">
        ← All accounts
      </Link>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading account…">
            <div className="space-y-4">
              <StatCardsSkeleton />
              <PostListSkeleton rows={3} />
            </div>
          </SkeletonRegion>
        }
      >
        <AccountView params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function AccountView({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const days = sp.days === "7" ? 7 : sp.days === "90" ? 90 : 28;

  const acc = await getOwnedAccount(user.id, id);
  if (!acc) notFound();

  return (
    <AccountHeader acc={acc}>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading insights…">
            <ChartSkeleton />
          </SkeletonRegion>
        }
      >
        <Insights acc={acc} days={days} />
      </Suspense>
    </AccountHeader>
  );
}

async function Insights({ acc, days }: { acc: OwnedAccount; days: number }) {
  let report;
  try {
    report = await getInsightReport(acc, days);
  } catch (e) {
    await recordAccountError(acc.id, e);
    const auth = e instanceof MetaApiError && e.isAuthError;
    return (
      <Alert>
        {auth ? "Facebook no longer accepts this account's access. " : "Couldn't load data from Meta: "}
        {errorMessage(e)}
        {auth && (
          <>
            {" "}
            <a href="/api/meta/connect" className="font-medium underline">
              Reconnect
            </a>
          </>
        )}
      </Alert>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Performance</h2>
        <div className="flex rounded-lg bg-white p-0.5 shadow-sm ring-1 ring-slate-200">
          {[7, 28, 90].map((d) => (
            <Link
              key={d}
              href={`/dashboard/social/accounts/${acc.id}?days=${d}`}
              className={`rounded-md px-3 py-1 text-xs font-medium ${d === days ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {d} days
            </Link>
          ))}
        </div>
      </div>

      {report.error && <Alert>Couldn&apos;t load posts: {report.error}</Alert>}

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Posts" value={fmtNum.format(report.posts.length)} hint={`in the last ${days} days (recent 25)`} />
        <Stat label={acc.platform === "FACEBOOK" ? "Reactions" : "Likes"} value={fmtCompact.format(report.engagement.likes)} />
        <Stat label="Comments" value={fmtCompact.format(report.engagement.comments)} />
        <Stat
          label="Engagement / post"
          value={fmtNum.format(report.engagement.perPost)}
          hint={acc.platform === "FACEBOOK" ? `${fmtNum.format(report.engagement.shares)} shares` : undefined}
        />
      </dl>

      {report.metrics.length > 0 && (
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {report.metrics.map((m) => (
            <div key={m.key} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <dt className="text-sm text-slate-500">{m.title}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{fmtCompact.format(m.total)}</dd>
              <MiniBars series={m.series} label={m.title} />
            </div>
          ))}
        </dl>
      )}
      {report.unavailable.length > 0 && (
        <p className="text-xs text-slate-500">
          Not available for this account or permission set: {report.unavailable.join(", ")}.
          {acc.platform === "INSTAGRAM" ? " Instagram only reports the last 30 days." : ""}
        </p>
      )}

      <Card title="Recent posts">
        {report.posts.length === 0 ? (
          <div className="p-5">
            <EmptyState title={`No posts in the last ${days} days`} />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {report.posts.map((p) => (
              <li key={p.id} className="flex gap-4 px-5 py-4">
                {p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.imageUrl} alt="" className="h-16 w-16 shrink-0 rounded-lg bg-slate-100 object-cover" />
                ) : (
                  <div className="h-16 w-16 shrink-0 rounded-lg bg-slate-100" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm text-slate-800">{p.text || <span className="text-slate-400">(no text)</span>}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {fmtDateTime.format(new Date(p.createdAt))} · {fmtNum.format(p.likes)} {acc.platform === "FACEBOOK" ? "reactions" : "likes"} ·{" "}
                    {fmtNum.format(p.comments)} comments
                    {acc.platform === "FACEBOOK" && <> · {fmtNum.format(p.shares)} shares</>}
                    {report.topPost?.id === p.id && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-700">Top post</span>}
                  </p>
                  <div className="mt-1 flex gap-1">
                    <Link href={`/dashboard/social/accounts/${acc.id}/posts/${encodeURIComponent(p.id)}`} className={btn.ghost}>
                      Report &amp; comments
                    </Link>
                    {p.permalink && (
                      <a href={p.permalink} target="_blank" rel="noreferrer" className={btn.ghost}>
                        Open ↗
                      </a>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
