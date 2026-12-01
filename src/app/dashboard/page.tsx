import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { getDashboardStats } from "@/lib/stats";
import { ACTION_LABELS } from "@/lib/meta/activity";
import { AccountAvatar, Card, Stat, StatusBadge, btn, fmtCompact, fmtDateTime, fmtNum } from "@/components/social";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <div className="w-full space-y-4">
      <Suspense fallback={<OverviewSkeleton />}>
        <Overview />
      </Suspense>
    </div>
  );
}

async function Overview() {
  const user = await requireUser();
  const s = await getDashboardStats(user.id);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Welcome back, {user.name.split(" ")[0]}</h1>
          <p className="mt-1 text-sm text-slate-500">Here&apos;s what&apos;s happening across your social accounts.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/dashboard/social" className={btn.secondary}>
            Manage accounts
          </Link>
          <Link href="/dashboard/social/compose" className={btn.primary}>
            Create post
          </Link>
        </div>
      </div>

      {s.needsAttention > 0 && (
        <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
          {s.needsAttention} account{s.needsAttention > 1 ? "s need" : " needs"} to be reconnected.{" "}
          <Link href="/dashboard/social" className="font-medium underline">
            Review accounts
          </Link>
        </div>
      )}

      {s.removed > 0 && (
        <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200">
          {s.removed} post{s.removed > 1 ? "s were" : " was"} deleted directly on Facebook/Instagram, outside SocialMediaSyncHub.{" "}
          <Link href="/dashboard/social/posts?tab=removed" className="font-medium underline">
            Review
          </Link>
        </div>
      )}
      {s.failed > 0 && (
        <div className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">
          {s.failed} post{s.failed > 1 ? "s" : ""} failed to publish.{" "}
          <Link href="/dashboard/social/posts?tab=failed" className="font-medium underline">
            Retry or fix
          </Link>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Connected accounts" value={fmtNum.format(s.accounts.length)} />
        <Stat label="Total followers" value={fmtCompact.format(s.followers)} />
        <Stat label="Published (30 days)" value={fmtNum.format(s.published)} />
        <Stat label="Scheduled" value={fmtNum.format(s.scheduled)} hint={s.failed ? `${s.failed} failed` : undefined} />
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Your accounts"
          actions={
            <Link href="/dashboard/social" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
              Manage
            </Link>
          }
        >
          {s.accounts.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <p className="text-sm text-slate-500">Connect your Facebook Pages and Instagram accounts to get started.</p>
              <a href="/api/meta/connect" className={`${btn.primary} mt-4`}>
                Connect Facebook &amp; Instagram
              </a>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {s.accounts.map((a) => (
                <li key={a.id}>
                  <Link href={`/dashboard/social/accounts/${a.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                    <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-900">
                      {a.platform === "INSTAGRAM" && a.username ? `@${a.username}` : a.name}
                    </span>
                    {a.status !== "ACTIVE" && <StatusBadge status={a.status} />}
                    <span className="text-sm tabular-nums text-slate-600">{a.followers != null ? fmtCompact.format(a.followers) : "—"}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card
          title="Upcoming posts"
          actions={
            <Link href="/dashboard/social/posts?tab=scheduled" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
              View all
            </Link>
          }
        >
          {s.upcoming.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-slate-500">Nothing scheduled.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {s.upcoming.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-5 py-3">
                  <AccountAvatar name={p.account.name} pictureUrl={p.account.pictureUrl} platform={p.account.platform} size="sm" />
                  <p className="min-w-0 flex-1 truncate text-sm text-slate-700">{p.message}</p>
                  <span className="shrink-0 text-xs text-slate-500">{p.scheduledAt ? fmtDateTime.format(p.scheduledAt) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card
        title="Recent activity"
        actions={
          <Link href="/dashboard/social/activity" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
            View all
          </Link>
        }
      >
        {s.recentActivity.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">No activity yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {s.recentActivity.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                <span className={`h-2 w-2 shrink-0 rounded-full ${a.success ? "bg-emerald-500" : "bg-red-500"}`} />
                <span className="min-w-0 flex-1 truncate text-slate-800">
                  {ACTION_LABELS[a.action] ?? a.action}
                  {!a.success && <span className="text-red-600"> failed</span>}
                  {a.account && <span className="text-slate-500"> · {a.account.name}</span>}
                </span>
                <time className="shrink-0 text-xs text-slate-400">{fmtDateTime.format(a.createdAt)}</time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <div className="h-12 w-72 animate-pulse rounded-lg bg-slate-200/70" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-slate-200/70" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-xl bg-slate-200/70" />
    </div>
  );
}
