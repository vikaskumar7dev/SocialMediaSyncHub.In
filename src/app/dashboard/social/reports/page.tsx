import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { accountScope } from "@/lib/brand";
import { decrypt } from "@/lib/crypto";
import { recordAccountError } from "@/lib/meta/accounts";
import { getInsightReport } from "@/lib/meta/insights";
import { errorMessage } from "@/lib/meta/graph";
import { getPublishingStats } from "@/lib/stats";
import { AccountAvatar, Card, EmptyState, PageHeader, Stat, btn, fmtCompact, fmtNum } from "@/components/social";

import { ChartSkeleton, SkeletonRegion, StatCardsSkeleton } from "@/components/skeleton";
export const metadata: Metadata = { title: "Reports" };

export default function ReportsPage({ searchParams }: PageProps<"/dashboard/social/reports">) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Reports"
        description="Audience and engagement across every account you manage, plus your publishing activity."
        actions={
          <a href="/api/social/reports/export" className={btn.secondary}>
            Export posts (CSV)
          </a>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading reports…">
            <div className="space-y-4">
              <StatCardsSkeleton />
              <ChartSkeleton />
            </div>
          </SkeletonRegion>
        }
      >
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Report({ searchParams }: { searchParams: PageProps<"/dashboard/social/reports">["searchParams"] }) {
  const user = await requireUser();
  const sp = await searchParams;
  const days = sp.days === "7" ? 7 : sp.days === "90" ? 90 : 28;

  const [accounts, publishing] = await Promise.all([
    prisma.socialAccount.findMany({
      where: {
        ...(await accountScope(user.id)),
        status: { not: "DISCONNECTED" },
      },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
    }),
    getPublishingStats(user.id, days),
  ]);

  if (!accounts.length) {
    return (
      <EmptyState
        title="No accounts to report on"
        action={
          <a href="/api/meta/connect" className={btn.primary}>
            Connect Facebook &amp; Instagram
          </a>
        }
      />
    );
  }

  const rows = await Promise.all(
    accounts.map(async (a) => {
      if (a.status !== "ACTIVE") return { account: a, error: a.lastError ?? "Needs reconnect" };
      try {
        const report = await getInsightReport({ ...a, token: decrypt(a.accessTokenEnc) }, days);
        return { account: a, report };
      } catch (e) {
        await recordAccountError(a.id, e);
        return { account: a, error: errorMessage(e) };
      }
    }),
  );

  const totalFollowers = accounts.reduce((s, a) => s + (a.followers ?? 0), 0);
  const totals = rows.reduce(
    (t, r) => {
      if (!r.report) return t;
      t.posts += r.report.posts.length;
      t.engagement += r.report.engagement.total;
      const reach = r.report.metrics.find((m) => m.key === "reach" || m.key === "page_total_media_view_unique");
      t.reach += reach?.total ?? 0;
      return t;
    },
    { posts: 0, engagement: 0, reach: 0 },
  );

  return (
    <>
      <div className="flex justify-end">
        <div className="flex rounded-lg bg-white p-0.5 shadow-sm ring-1 ring-slate-200">
          {[7, 28, 90].map((d) => (
            <Link
              key={d}
              href={`/dashboard/social/reports?days=${d}`}
              className={`rounded-md px-3 py-1 text-xs font-medium ${d === days ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {d} days
            </Link>
          ))}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Total followers" value={fmtCompact.format(totalFollowers)} hint={`${accounts.length} accounts`} />
        <Stat label="Posts" value={fmtNum.format(totals.posts)} hint={`last ${days} days, all accounts`} />
        <Stat label="Engagements" value={fmtCompact.format(totals.engagement)} hint="reactions/likes + comments + shares" />
        <Stat label="Reach" value={totals.reach ? fmtCompact.format(totals.reach) : "—"} hint="where Meta reports it" />
      </dl>

      <Card title="By account">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Account</th>
                <th className="px-5 py-2.5 text-right">Followers</th>
                <th className="px-5 py-2.5 text-right">Posts</th>
                <th className="px-5 py-2.5 text-right">Likes</th>
                <th className="px-5 py-2.5 text-right">Comments</th>
                <th className="px-5 py-2.5 text-right">Shares</th>
                <th className="px-5 py-2.5 text-right">Eng./post</th>
                <th className="px-5 py-2.5 text-right">Reach</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ account: a, report, error }) => {
                const reach = report?.metrics.find((m) => m.key === "reach" || m.key === "page_total_media_view_unique");
                return (
                  <tr key={a.id}>
                    <td className="px-5 py-3">
                      <Link href={`/dashboard/social/accounts/${a.id}?days=${days}`} className="flex items-center gap-3 hover:text-indigo-600">
                        <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
                        <span className="font-medium">{a.platform === "INSTAGRAM" && a.username ? `@${a.username}` : a.name}</span>
                      </Link>
                      {error && <p className="mt-1 text-xs text-amber-700">{error}</p>}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums">{a.followers != null ? fmtNum.format(a.followers) : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{report ? report.posts.length : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{report ? fmtNum.format(report.engagement.likes) : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{report ? fmtNum.format(report.engagement.comments) : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{report && a.platform === "FACEBOOK" ? fmtNum.format(report.engagement.shares) : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{report ? fmtNum.format(report.engagement.perPost) : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{reach ? fmtNum.format(reach.total) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={`Publishing through SocialMediaSyncHub (last ${days} days)`}>
        <dl className="grid grid-cols-2 gap-px bg-slate-100 sm:grid-cols-4">
          {[
            ["Published", publishing.published],
            ["Scheduled (upcoming)", publishing.scheduled],
            ["Failed", publishing.failed],
            ["Drafts", publishing.drafts],
          ].map(([label, v]) => (
            <div key={label as string} className="bg-white px-5 py-4">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{fmtNum.format(v as number)}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}
