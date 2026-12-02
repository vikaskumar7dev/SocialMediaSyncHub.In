import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { postScope } from "@/lib/brand";
import type { PostStatus } from "@/generated/prisma/enums";
import { cancelPost, deletePost, publishPostNow, syncPublishedPosts } from "@/app/actions/social";
import { ConfirmButton } from "@/components/confirm-button";
import { Pagination, hrefWith, readPaging } from "@/components/pagination";
import { PostListSkeleton, SkeletonRegion, TabsSkeleton } from "@/components/skeleton";
import { SearchBox } from "@/components/search-box";
import type { Prisma } from "@/generated/prisma/client";
import { AccountAvatar, EmptyState, PageHeader, StatusBadge, btn, fmtDateTime } from "@/components/social";

export const metadata: Metadata = { title: "Posts" };

type Platform = "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
const PLATFORMS: Platform[] = ["FACEBOOK", "INSTAGRAM", "THREADS", "YOUTUBE", "LINKEDIN"];
const PLATFORM_NAME: Record<Platform, string> = {
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  THREADS: "Threads",
  YOUTUBE: "YouTube",
  LINKEDIN: "LinkedIn",
};

const TABS: { key: string; label: string; statuses?: PostStatus[] }[] = [
  { key: "all", label: "All" },
  {
    key: "scheduled",
    label: "Scheduled",
    statuses: ["SCHEDULED", "PUBLISHING"],
  },
  { key: "published", label: "Published", statuses: ["PUBLISHED"] },
  { key: "drafts", label: "Drafts", statuses: ["DRAFT"] },
  { key: "failed", label: "Failed", statuses: ["FAILED"] },
  { key: "removed", label: "Deleted on platform", statuses: ["REMOVED"] },
  { key: "cancelled", label: "Cancelled", statuses: ["CANCELLED"] },
];

export default function PostsPage({ searchParams }: PageProps<"/dashboard/social/posts">) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Posts"
        description="Everything you've published, scheduled or drafted through SocialMediaSyncHub."
        actions={
          <>
            <form action={syncPublishedPosts}>
              <ConfirmButton className={btn.secondary} pendingText="Checking…">
                Check posts on Facebook &amp; Instagram
              </ConfirmButton>
            </form>
            <a href="/api/social/reports/export" className={btn.secondary}>
              Export CSV
            </a>
            <Link href="/dashboard/social/compose" className={btn.primary}>
              Create post
            </Link>
          </>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading posts…" className="space-y-4">
            <TabsSkeleton count={7} />
            <PostListSkeleton />
          </SkeletonRegion>
        }
      >
        <PostList searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function PostList({ searchParams }: { searchParams: PageProps<"/dashboard/social/posts">["searchParams"] }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tabKey = typeof sp.tab === "string" ? sp.tab : "all";
  const batch = typeof sp.batch === "string" ? sp.batch : undefined;
  const tab = TABS.find((t) => t.key === tabKey) ?? TABS[0];
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const platform = typeof sp.platform === "string" && PLATFORMS.includes(sp.platform as Platform) ? (sp.platform as Platform) : undefined;
  const { page, pageSize, skip, take } = readPaging(sp);

  const scope = await postScope(user.id);
  // Search + platform filter apply to the tab counts too, so the numbers match what's listed.
  const filtered: Prisma.PostWhereInput = {
    ...scope,
    ...(q ? { message: { contains: q } } : {}),
    ...(platform ? { account: { ...(scope.account as object | undefined), platform } } : {}),
  };
  const where: Prisma.PostWhereInput = {
    ...filtered,
    ...(tab.statuses ? { status: { in: tab.statuses } } : {}),
    ...(batch ? { batchId: batch } : {}),
  };
  const [posts, total, counts] = await Promise.all([
    prisma.post.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take,
      include: {
        account: {
          select: {
            id: true,
            name: true,
            username: true,
            platform: true,
            pictureUrl: true,
          },
        },
        media: {
          orderBy: { position: "asc" },
          select: {
            media: { select: { id: true, kind: true, originalName: true } },
          },
        },
      },
    }),
    prisma.post.count({ where }),
    prisma.post.groupBy({ by: ["status"], where: filtered, _count: true }),
  ]);
  const countFor = (statuses?: PostStatus[]) => counts.filter((c) => !statuses || statuses.includes(c.status)).reduce((a, c) => a + c._count, 0);

  const removedCount = countFor(["REMOVED"]);
  const base = "/dashboard/social/posts";
  const filtering = !!(q || platform);

  return (
    <div className="space-y-4">
      {removedCount > 0 && tab.key !== "removed" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200">
          <span>
            {removedCount} published post{removedCount > 1 ? "s were" : " was"} deleted directly on Facebook/Instagram, outside SocialMediaSyncHub.
          </span>
          <Link href="/dashboard/social/posts?tab=removed" className="font-medium underline">
            Review
          </Link>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox placeholder="Search post text…" defaultValue={q} />
        <div className="flex flex-wrap gap-1 text-xs">
          {[undefined, ...PLATFORMS].map((p) => (
            <Link
              key={p ?? "all"}
              href={hrefWith(base, sp, {
                platform: p ?? null,
                page: null,
                batch: null,
              })}
              className={`rounded-full px-3 py-1.5 ring-1 ${
                platform === p ? "bg-indigo-50 font-medium text-indigo-700 ring-indigo-200" : "bg-white text-slate-600 ring-slate-200 hover:bg-slate-50"
              }`}
            >
              {p ? PLATFORM_NAME[p] : "All platforms"}
            </Link>
          ))}
        </div>
        {filtering && (
          <Link href={hrefWith(base, sp, { q: null, platform: null, page: null })} className="text-xs font-medium text-slate-500 hover:text-slate-800">
            Clear filters ✕
          </Link>
        )}
      </div>

      <nav className="flex flex-wrap gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={hrefWith(base, sp, {
              tab: t.key === "all" ? null : t.key,
              page: null,
              batch: null,
            })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              t.key === tab.key && !batch ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            {t.label} <span className="ml-1 text-xs text-slate-400">{countFor(t.statuses)}</span>
          </Link>
        ))}
      </nav>

      {batch && (
        <p className="text-sm text-slate-600">
          Showing the post you just created.{" "}
          <Link href="/dashboard/social/posts" className="font-medium text-indigo-600">
            Show all
          </Link>
        </p>
      )}

      {posts.length === 0 ? (
        <EmptyState
          title={filtering ? "No posts match these filters" : "Nothing here yet"}
          action={
            <Link href="/dashboard/social/compose" className={btn.primary}>
              Create post
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {posts.map((p) => {
            const firstMedia = p.media[0]?.media;
            return (
              <li key={p.id} className="flex gap-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                {firstMedia ? (
                  <div className="relative h-20 w-20 shrink-0">
                    {firstMedia.kind === "IMAGE" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`/api/media/${firstMedia.id}`} alt="" className="h-20 w-20 rounded-lg bg-slate-100 object-cover" />
                    ) : (
                      <video src={`/api/media/${firstMedia.id}#t=0.5`} muted preload="metadata" className="h-20 w-20 rounded-lg bg-black object-cover" />
                    )}
                    {p.media.length > 1 && (
                      <span className="absolute top-1 right-1 rounded bg-black/70 px-1.5 text-[11px] font-medium text-white">1/{p.media.length}</span>
                    )}
                  </div>
                ) : p.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-lg bg-slate-100 object-cover" />
                ) : null}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <AccountAvatar name={p.account.name} pictureUrl={p.account.pictureUrl} platform={p.account.platform} size="sm" />
                    <Link href={`/dashboard/social/accounts/${p.account.id}`} className="text-sm font-medium text-slate-900 hover:text-indigo-600">
                      {p.account.platform === "INSTAGRAM" && p.account.username ? `@${p.account.username}` : p.account.name}
                    </Link>
                    <StatusBadge status={p.status} />
                    <span className="text-xs text-slate-500">
                      {p.status === "REMOVED" && p.removedAt
                        ? `Deletion detected ${fmtDateTime.format(p.removedAt)}`
                        : p.status === "PUBLISHED" && p.publishedAt
                          ? `Published ${fmtDateTime.format(p.publishedAt)}`
                          : p.scheduledAt
                            ? `${p.status === "SCHEDULED" ? "Scheduled for" : "Was scheduled for"} ${fmtDateTime.format(p.scheduledAt)}`
                            : `Created ${fmtDateTime.format(p.createdAt)}`}
                    </span>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap text-sm text-slate-700">
                    {p.message || (
                      <span className="text-slate-400">
                        ({firstMedia ? (p.media.length > 1 ? `${p.media.length} photos` : firstMedia.kind === "VIDEO" ? "video" : "photo") : "no text"})
                      </span>
                    )}
                  </p>
                  {p.status === "PUBLISHED" && (
                    <p className="text-xs text-slate-400">{p.lastCheckedAt ? `Confirmed live ${fmtDateTime.format(p.lastCheckedAt)}` : "Not checked yet"}</p>
                  )}
                  {p.link && <p className="truncate text-xs text-indigo-600">{p.link}</p>}
                  {p.error && (
                    <p className="rounded-md bg-red-50 px-2 py-1 text-xs text-red-700">
                      <span className="font-medium">{p.status === "REMOVED" ? "Deleted outside the app: " : "Error: "}</span>
                      {p.error}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-1 pt-1">
                    {p.permalink && p.status !== "REMOVED" && (
                      <a href={p.permalink} target="_blank" rel="noreferrer" className={btn.ghost}>
                        View on {PLATFORM_NAME[p.account.platform as Platform] ?? "platform"} ↗
                      </a>
                    )}
                    {p.status === "PUBLISHED" && p.externalId && (
                      <Link href={`/dashboard/social/accounts/${p.account.id}/posts/${encodeURIComponent(p.externalId)}`} className={btn.ghost}>
                        Report &amp; comments
                      </Link>
                    )}
                    {["DRAFT", "FAILED", "SCHEDULED", "CANCELLED", "REMOVED"].includes(p.status) && (
                      <form action={publishPostNow}>
                        <input type="hidden" name="postId" value={p.id} />
                        <ConfirmButton className={btn.ghost} pendingText="Publishing…" confirm="Publish this post now?">
                          {p.status === "FAILED" ? "Retry now" : p.status === "REMOVED" ? "Publish again" : "Publish now"}
                        </ConfirmButton>
                      </form>
                    )}
                    {p.status === "SCHEDULED" && (
                      <form action={cancelPost}>
                        <input type="hidden" name="postId" value={p.id} />
                        <ConfirmButton className={btn.ghost}>Cancel schedule</ConfirmButton>
                      </form>
                    )}
                    {p.status === "PUBLISHED" && (p.account.platform === "FACEBOOK" || p.account.platform === "LINKEDIN") && (
                      <form action={deletePost}>
                        <input type="hidden" name="postId" value={p.id} />
                        <input type="hidden" name="remote" value="1" />
                        <ConfirmButton
                          className={btn.danger}
                          confirm={`Delete this post from ${p.account.platform === "LINKEDIN" ? "LinkedIn" : "the Facebook Page"} as well? This cannot be undone.`}
                        >
                          Delete from {p.account.platform === "LINKEDIN" ? "LinkedIn" : "Facebook"}
                        </ConfirmButton>
                      </form>
                    )}
                    {p.status !== "PUBLISHING" && (
                      <form action={deletePost}>
                        <input type="hidden" name="postId" value={p.id} />
                        <ConfirmButton
                          className={btn.danger}
                          confirm={p.status === "PUBLISHED" ? "Remove this from your history? The live post stays online." : "Delete this post?"}
                        >
                          {p.status === "PUBLISHED" || p.status === "REMOVED" ? "Remove from history" : "Delete"}
                        </ConfirmButton>
                      </form>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Pagination basePath={base} searchParams={sp} page={page} pageSize={pageSize} total={total} noun="posts" />
    </div>
  );
}
