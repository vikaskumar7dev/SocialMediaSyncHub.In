import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { activityScope } from "@/lib/brand";
import { ACTION_LABELS } from "@/lib/meta/activity";
import { Pagination, hrefWith, readPaging } from "@/components/pagination";
import { RowsSkeleton, SkeletonRegion } from "@/components/skeleton";
import { SearchBox } from "@/components/search-box";
import type { Prisma } from "@/generated/prisma/client";
import { EmptyState, PageHeader, PlatformIcon, fmtDateTime } from "@/components/social";

export const metadata: Metadata = { title: "Activity" };

export default function ActivityPage({ searchParams }: PageProps<"/dashboard/social/activity">) {
  return (
    <div className="w-full space-y-4">
      <PageHeader title="Activity" description="A log of every action taken on your social accounts from SocialMediaSyncHub." />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading activity…">
            <RowsSkeleton rows={10} />
          </SkeletonRegion>
        }
      >
        <ActivityList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ActivityList({ searchParams }: { searchParams: PageProps<"/dashboard/social/activity">["searchParams"] }) {
  const user = await requireUser();
  const sp = await searchParams;
  const { page, pageSize, skip, take } = readPaging(sp, 50);
  const failedOnly = sp.failed === "1";
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const base = "/dashboard/social/activity";

  const where: Prisma.ActivityLogWhereInput = {
    ...(await activityScope(user.id)),
    ...(failedOnly ? { success: false } : {}),
    ...(q
      ? {
          AND: [
            {
              OR: [{ detail: { contains: q } }, { action: { contains: q } }, { account: { name: { contains: q } } }],
            },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.activityLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      include: {
        account: { select: { name: true, platform: true, username: true } },
      },
    }),
    prisma.activityLog.count({ where }),
  ]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <SearchBox placeholder="Search activity…" defaultValue={q} />
        <Link
          href={hrefWith(base, sp, { failed: null, page: null })}
          className={`rounded-full px-3 py-1 ring-1 ${!failedOnly ? "bg-indigo-50 text-indigo-700 ring-indigo-200" : "bg-white text-slate-600 ring-slate-200"}`}
        >
          All
        </Link>
        <Link
          href={hrefWith(base, sp, { failed: 1, page: null })}
          className={`rounded-full px-3 py-1 ring-1 ${failedOnly ? "bg-red-50 text-red-700 ring-red-200" : "bg-white text-slate-600 ring-slate-200"}`}
        >
          Errors only
        </Link>
      </div>

      {items.length === 0 ? (
        <EmptyState title={q || failedOnly ? "Nothing matches these filters" : "No activity yet"}>
          Connecting accounts, publishing and moderating comments will show up here.
        </EmptyState>
      ) : (
        <ol className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          {items.map((a) => (
            <li key={a.id} className="flex items-start gap-3 px-5 py-3">
              <span
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.success ? "bg-emerald-500" : "bg-red-500"}`}
                aria-label={a.success ? "Success" : "Failed"}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-slate-900">
                  <span className="font-medium">{ACTION_LABELS[a.action] ?? a.action}</span>
                  {!a.success && <span className="ml-1 text-red-600">failed</span>}
                  {a.account && (
                    <span className="ml-2 inline-flex items-center gap-1 text-slate-500">
                      <PlatformIcon platform={a.account.platform} className="h-3.5 w-3.5" />
                      {a.account.platform === "INSTAGRAM" && a.account.username ? `@${a.account.username}` : a.account.name}
                    </span>
                  )}
                </p>
                {a.detail && <p className="mt-0.5 truncate text-xs text-slate-500">{a.detail}</p>}
              </div>
              <time className="shrink-0 text-xs text-slate-400">{fmtDateTime.format(a.createdAt)}</time>
            </li>
          ))}
        </ol>
      )}

      <Pagination basePath={base} searchParams={sp} page={page} pageSize={pageSize} total={total} noun="entries" />
    </div>
  );
}
