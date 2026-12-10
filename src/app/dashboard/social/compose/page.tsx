import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { accountScope, getActiveBrand } from "@/lib/brand";
import { EmptyState, PageHeader, btn } from "@/components/social";
import { serializeMedia } from "@/lib/media";
import { Composer } from "./composer";

import { FormSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Create post" };

export default function ComposePage({ searchParams }: PageProps<"/dashboard/social/compose">) {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Create post"
        description="Write once and publish posts, Reels and Stories to your Facebook Pages, Instagram and Threads accounts — now or on a schedule."
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading composer…">
            <FormSkeleton />
          </SkeletonRegion>
        }
      >
        <ComposeLoader searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ComposeLoader({ searchParams }: { searchParams: PageProps<"/dashboard/social/compose">["searchParams"] }) {
  const user = await requireUser();
  const sp = await searchParams;
  const at = typeof sp.at === "string" ? sp.at : undefined;
  // Pre-attach uploads and text, e.g. from Clips ("?media=id1,id2&text=…").
  const initialMediaIds = (typeof sp.media === "string" ? sp.media : "")
    .split(",")
    .filter((x) => /^[\w-]{1,64}$/.test(x))
    .slice(0, 10);
  const initialMessage = typeof sp.text === "string" ? sp.text.slice(0, 5000) : "";

  const active = await getActiveBrand(user.id);
  const [accounts, recentMedia, hashtagSets, groups, pinned] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { ...(await accountScope(user.id)), status: "ACTIVE" },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        username: true,
        platform: true,
        pictureUrl: true,
        externalId: true,
      },
    }),
    prisma.media.findMany({
      where: { userId: user.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
    }),

    prisma.hashtagSet.findMany({
      where: { userId: user.id },
      orderBy: { name: "asc" },
      select: { id: true, name: true, tags: true },
    }),
    // Groups for the selected brand (plus groups that belong to no brand).
    prisma.accountGroup.findMany({
      where: {
        userId: user.id,
        ...(active && active.id !== "none" ? { OR: [{ brandId: active.id }, { brandId: null }] } : {}),
      },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        members: { select: { accountId: true } },
      },
    }),
    initialMediaIds.length ? prisma.media.findMany({ where: { userId: user.id, id: { in: initialMediaIds } } }) : Promise.resolve([]),
  ]);
  const library = [...pinned.filter((p) => !recentMedia.some((m) => m.id === p.id)), ...recentMedia];

  if (!accounts.length) {
    return (
      <EmptyState
        title="Connect an account first"
        action={
          <a href="/api/meta/connect" className={btn.primary}>
            Connect Facebook &amp; Instagram
          </a>
        }
      >
        You need at least one active Facebook Page, Instagram or Threads account to publish.
      </EmptyState>
    );
  }
  return (
    <Composer
      accounts={accounts}
      recentMedia={library.map(serializeMedia)}
      initialMediaIds={initialMediaIds.filter((id) => library.some((m) => m.id === id))}
      initialMessage={initialMessage}
      hashtagSets={hashtagSets}
      initialAt={at}
      groups={groups.map((g) => ({
        id: g.id,
        name: g.name,
        accountIds: g.members.map((m) => m.accountId),
      }))}
    />
  );
}
