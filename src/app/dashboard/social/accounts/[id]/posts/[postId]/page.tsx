import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { getOwnedAccount, recordAccountError } from "@/lib/meta/accounts";
import { getComments } from "@/lib/meta/content";
import { getPostReport } from "@/lib/meta/post-report";
import { errorMessage, isNotFound, isPossiblyMissing } from "@/lib/meta/graph";
import { deleteLivePost, toggleInstagramComments } from "@/app/actions/social";
import { Alert } from "@/components/form";
import { ConfirmButton } from "@/components/confirm-button";
import { AccountAvatar, Card, EmptyState, Stat, btn, fmtCompact, fmtDateTime, fmtNum } from "@/components/social";
import { CommentThread } from "./comment-thread";
import { EditTextForm, PrintButton } from "./post-controls";

import { RowsSkeleton, SkeletonRegion, StatCardsSkeleton } from "@/components/skeleton";
export const metadata: Metadata = { title: "Post report" };

type Props = PageProps<"/dashboard/social/accounts/[id]/posts/[postId]">;

const REACTION_EMOJI: Record<string, string> = {
  LIKE: "👍",
  LOVE: "❤️",
  CARE: "🥰",
  HAHA: "😆",
  WOW: "😮",
  SAD: "😢",
  ANGRY: "😡",
};

export default function PostReportPage({ params }: Props) {
  return (
    <div className="w-full space-y-4">
      <Suspense
        fallback={
          <SkeletonRegion label="Loading post report…">
            <div className="space-y-4">
              <StatCardsSkeleton />
              <RowsSkeleton rows={5} avatar />
            </div>
          </SkeletonRegion>
        }
      >
        <PostReportView params={params} />
      </Suspense>
    </div>
  );
}

function fmtMetric(key: string, v: number) {
  // Watch-time metrics come back in milliseconds.
  if (/watch_time|time_watched|view_total_time/.test(key)) {
    const s = v / 1000;
    if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
    return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`;
  }
  return fmtNum.format(v);
}

async function PostReportView({ params }: Pick<Props, "params">) {
  const user = await requireUser();
  const { id, postId: rawPostId } = await params;
  const postId = decodeURIComponent(rawPostId);
  const acc = await getOwnedAccount(user.id, id);
  if (!acc) notFound();

  const back = (
    <Link href={`/dashboard/social/accounts/${acc.id}`} className="text-sm font-medium text-slate-500 hover:text-slate-800 print:hidden">
      ← {acc.name}
    </Link>
  );

  let report, comments;
  try {
    [report, comments] = await Promise.all([getPostReport(acc, postId), getComments(acc, postId)]);
  } catch (e) {
    await recordAccountError(acc.id, e);
    const gone = isNotFound(e) || isPossiblyMissing(e);
    return (
      <>
        {back}
        <Alert>
          {gone ? (
            <>
              This post can&apos;t be found on {acc.platform === "FACEBOOK" ? "Facebook" : "Instagram"}. It was probably deleted there. Use{" "}
              <Link href="/dashboard/social/posts" className="font-medium underline">
                Check posts
              </Link>{" "}
              to update its status.
            </>
          ) : (
            <>Couldn&apos;t load this post from Meta: {errorMessage(e)}</>
          )}
        </Alert>
      </>
    );
  }

  // Was it published from SocialMediaSyncHub?
  const ours = await prisma.post.findFirst({
    where: { userId: user.id, externalId: report.id },
    select: {
      publishedAt: true,
      scheduledAt: true,
      createdAt: true,
      batchId: true,
    },
  });

  const where = acc.platform === "FACEBOOK" ? "Facebook" : "Instagram";
  const interactions = report.likes + report.comments + report.shares + (report.saves ?? 0);
  const totalReactions = report.reactions.reduce((a, r) => a + r.count, 0);

  return (
    <>
      <div className="flex items-center justify-between gap-4">
        {back}
        <PrintButton />
      </div>

      <Card>
        <div className="flex flex-col gap-5 p-5 sm:flex-row">
          {report.images.length > 0 && (
            <div className="grid w-full shrink-0 grid-cols-3 gap-1 sm:w-56 sm:grid-cols-2">
              {report.images.slice(0, 4).map((src, i) => (
                <div key={src} className={`relative overflow-hidden rounded-lg bg-slate-100 ${report.images.length === 1 ? "col-span-3 sm:col-span-2" : ""}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={src} alt="" className="aspect-square w-full object-cover" />
                  {i === 3 && report.images.length > 4 && (
                    <span className="absolute inset-0 grid place-items-center bg-black/50 text-sm font-semibold text-white">+{report.images.length - 4}</span>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <AccountAvatar name={acc.name} pictureUrl={acc.pictureUrl} platform={acc.platform} size="sm" />
              <span className="text-sm font-medium text-slate-900">{acc.platform === "INSTAGRAM" && acc.username ? `@${acc.username}` : acc.name}</span>
              <span className="text-xs text-slate-500">{fmtDateTime.format(new Date(report.createdAt))}</span>
              {report.mediaType && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                  {report.images.length > 1 ? `${report.images.length}-item carousel` : report.mediaType.toLowerCase().replace(/_/g, " ")}
                </span>
              )}
              {ours && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-700">Published via SocialMediaSyncHub</span>}
            </div>

            {report.canEditText ? (
              <EditTextForm accountId={acc.id} postId={report.id} text={report.text} />
            ) : (
              <p className="whitespace-pre-wrap text-sm text-slate-800">{report.text || <span className="text-slate-400">(no text)</span>}</p>
            )}

            <div className="flex flex-wrap gap-1 print:hidden">
              {report.permalink && (
                <a href={report.permalink} target="_blank" rel="noreferrer" className={btn.ghost}>
                  View on {where} ↗
                </a>
              )}
              {acc.platform === "INSTAGRAM" && report.commentsEnabled !== null && (
                <form action={toggleInstagramComments}>
                  <input type="hidden" name="accountId" value={acc.id} />
                  <input type="hidden" name="postId" value={report.id} />
                  <input type="hidden" name="enable" value={report.commentsEnabled ? "0" : "1"} />
                  <ConfirmButton
                    className={btn.ghost}
                    pendingText="Saving…"
                    confirm={report.commentsEnabled ? "Turn off comments on this Instagram post? People won't be able to comment." : undefined}
                  >
                    {report.commentsEnabled ? "Turn off comments" : "Turn on comments"}
                  </ConfirmButton>
                </form>
              )}
              {(acc.platform === "FACEBOOK" || acc.platform === "LINKEDIN") && (
                <form action={deleteLivePost}>
                  <input type="hidden" name="accountId" value={acc.id} />
                  <input type="hidden" name="postId" value={report.id} />
                  <ConfirmButton className={btn.danger} confirm={`Delete this post from ${acc.platform === "LINKEDIN" ? "LinkedIn" : "the Facebook Page"}? This cannot be undone.`}>
                    Delete post
                  </ConfirmButton>
                </form>
              )}
            </div>
            {acc.platform === "INSTAGRAM" && report.commentsEnabled === false && (
              <p className="text-xs text-amber-700">Comments are turned off for this post.</p>
            )}
          </div>
        </div>
      </Card>

      <section className="space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Performance</h2>
        <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat label="Reach" value={report.reach != null ? fmtCompact.format(report.reach) : "—"} hint="Unique people/accounts" />
          <Stat label="Views" value={report.views != null ? fmtCompact.format(report.views) : "—"} />
          <Stat
            label="Interactions"
            value={fmtCompact.format(interactions)}
            hint={acc.platform === "FACEBOOK" ? "Reactions + comments + shares" : "Likes + comments + shares + saves"}
          />
          <Stat
            label="Engagement rate"
            value={report.engagementRate != null ? `${(report.engagementRate * 100).toFixed(1)}%` : "—"}
            hint={report.engagementRate != null ? "Interactions ÷ reach" : "Needs reach data"}
          />
        </dl>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Engagement">
            <dl className="grid grid-cols-2 gap-px bg-slate-100 sm:grid-cols-4">
              {[
                [acc.platform === "FACEBOOK" ? "Reactions" : "Likes", report.likes],
                ["Comments", report.comments],
                ["Shares", report.shares],
                ["Saves", report.saves],
              ].map(([label, v]) => (
                <div key={label as string} className="bg-white px-4 py-3">
                  <dt className="text-xs text-slate-500">{label}</dt>
                  <dd className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{v == null ? "—" : fmtNum.format(v as number)}</dd>
                </div>
              ))}
            </dl>
            {totalReactions > 0 && (
              <div className="space-y-2 p-4">
                <p className="text-xs font-medium text-slate-500">Reactions by type</p>
                {report.reactions.map((r) => (
                  <div key={r.type} className="flex items-center gap-2 text-sm">
                    <span className="w-24 shrink-0 text-slate-700">
                      {REACTION_EMOJI[r.type]} {r.type.charAt(0) + r.type.slice(1).toLowerCase()}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{
                          width: `${(r.count / totalReactions) * 100}%`,
                        }}
                      />
                    </div>
                    <span className="w-10 text-right tabular-nums text-slate-600">{fmtNum.format(r.count)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={`${where} insights`}>
            {report.metrics.length === 0 ? (
              <p className="p-4 text-sm text-slate-500">
                Meta didn&apos;t return insights for this post. Insights need the <code>read_insights</code> / <code>instagram_manage_insights</code> permission
                and are only kept for posts from the last 2 years.
              </p>
            ) : (
              <dl className="divide-y divide-slate-100">
                {report.metrics.map((m) => (
                  <div key={m.key} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <dt className="text-slate-600">
                      {m.title}
                      {m.hint && <span className="ml-1 text-xs text-slate-400">· {m.hint}</span>}
                    </dt>
                    <dd className="font-semibold tabular-nums text-slate-900">{fmtMetric(m.key, m.value)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
        </div>
        {report.unavailable.length > 0 && <p className="text-xs text-slate-400">Not available for this post: {report.unavailable.join(", ")}.</p>}
        {ours && (
          <p className="text-xs text-slate-500">
            Created in SocialMediaSyncHub {fmtDateTime.format(ours.createdAt)}
            {ours.scheduledAt && <> · scheduled for {fmtDateTime.format(ours.scheduledAt)}</>}
            {ours.publishedAt && <> · published {fmtDateTime.format(ours.publishedAt)}</>}
          </p>
        )}
      </section>

      <Card title={`Comments (${comments.length})`} className="print:hidden">
        {comments.length === 0 ? (
          <div className="p-5">
            <EmptyState title={report.commentsEnabled === false ? "Comments are turned off" : "No comments yet"} />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {comments.map((c) => (
              <li key={c.id} className="px-5 py-4">
                <CommentThread comment={c} accountId={acc.id} postId={report.id} postText={report.text?.slice(0, 600) || undefined} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
