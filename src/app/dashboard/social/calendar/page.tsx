import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { postScope } from "@/lib/brand";
import { PageHeader, btn } from "@/components/social";
import { CalendarView, type CalendarPost, type CalendarViewMode } from "./calendar-view";

import { CalendarSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Content calendar" };

type SP = PageProps<"/dashboard/social/calendar">["searchParams"];

export default function CalendarPage({ searchParams }: PageProps<"/dashboard/social/calendar">) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Content calendar"
        description="Click any future day or time to schedule a post there. Drag scheduled posts and drafts to move them."
        actions={
          <Link href="/dashboard/social/compose" className={btn.primary}>
            Create post
          </Link>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading calendar…">
            <CalendarSkeleton />
          </SkeletonRegion>
        }
      >
        <CalendarData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function CalendarData({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const sp = await searchParams;
  const view: CalendarViewMode = sp.view === "week" || sp.view === "day" ? sp.view : "month";
  // Anchor date (YYYY-MM-DD in the viewer's calendar). Without one, the browser uses "today".
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : null;

  const anchor = date ? new Date(`${date}T12:00:00Z`) : new Date();
  const y = anchor.getUTCFullYear();
  const mo = anchor.getUTCMonth();
  // Generous window covering the whole month grid (and the week/day around the anchor) in any time zone.
  const from = new Date(Date.UTC(y, mo, 1) - 14 * 86400_000);
  const to = new Date(Date.UTC(y, mo + 1, 1) + 14 * 86400_000);

  const posts = await prisma.post.findMany({
    where: {
      ...(await postScope(user.id)),
      OR: [{ scheduledAt: { gte: from, lt: to } }, { publishedAt: { gte: from, lt: to } }, { status: "DRAFT", createdAt: { gte: from, lt: to } }],
    },
    orderBy: { createdAt: "asc" },
    take: 2000,
    include: {
      account: {
        select: { id: true, name: true, username: true, platform: true },
      },
      media: {
        take: 1,
        orderBy: { position: "asc" },
        select: { media: { select: { id: true, kind: true } } },
      },
    },
  });

  const items: CalendarPost[] = posts.map((p) => ({
    id: p.id,
    status: p.status,
    postType: p.postType,
    message: p.message,
    at: (p.status === "PUBLISHED" || p.status === "REMOVED" ? (p.publishedAt ?? p.scheduledAt) : (p.scheduledAt ?? p.createdAt))!.toISOString(),
    accountId: p.account.id,
    accountLabel: p.account.platform !== "FACEBOOK" && p.account.username ? `@${p.account.username}` : p.account.name,
    platform: p.account.platform,
    externalId: p.externalId,
    batchId: p.batchId,
    thumb: p.media[0]?.media.kind === "IMAGE" ? `/api/media/${p.media[0].media.id}` : (p.imageUrl ?? null),
  }));

  return <CalendarView view={view} date={date} posts={items} />;
}
