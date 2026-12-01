import Link from "next/link";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { getOwnedAccount, recordAccountError, type OwnedAccount } from "@/lib/meta/accounts";
import { getTaggedMedia } from "@/lib/meta/post-report";
import { errorMessage } from "@/lib/meta/graph";
import { Alert } from "@/components/form";
import { EmptyState, fmtDateTime, fmtNum } from "@/components/social";
import { AccountHeader } from "../account-header";

import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Tagged posts" };

type Props = PageProps<"/dashboard/social/accounts/[id]/tagged">;

export default function TaggedPage({ params }: Props) {
  return (
    <div className="w-full space-y-4">
      <Link href="/dashboard/social" className="text-sm font-medium text-slate-500 hover:text-slate-800">
        ← All accounts
      </Link>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading…">
            <CardGridSkeleton />
          </SkeletonRegion>
        }
      >
        <TaggedView params={params} />
      </Suspense>
    </div>
  );
}

async function TaggedView({ params }: Pick<Props, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const acc = await getOwnedAccount(user.id, id);
  if (!acc) notFound();
  if (acc.platform !== "INSTAGRAM") return <Alert>Tagged posts are only available for Instagram accounts.</Alert>;
  return (
    <AccountHeader acc={acc}>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading tagged posts…">
            <CardGridSkeleton />
          </SkeletonRegion>
        }
      >
        <Tagged acc={acc} />
      </Suspense>
    </AccountHeader>
  );
}

async function Tagged({ acc }: { acc: OwnedAccount }) {
  let items;
  try {
    items = await getTaggedMedia(acc);
  } catch (e) {
    await recordAccountError(acc.id, e);
    return <Alert>Couldn&apos;t load tagged posts: {errorMessage(e)}</Alert>;
  }
  if (!items.length) {
    return <EmptyState title="No one has tagged this account yet">Posts by other accounts that tag @{acc.username} appear here.</EmptyState>;
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((t) => (
        <li key={t.id} className="overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
          {t.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={t.imageUrl} alt="" className="aspect-square w-full bg-slate-100 object-cover" />
          ) : (
            <div className="aspect-square w-full bg-slate-100" />
          )}
          <div className="space-y-1 p-4">
            <p className="text-sm font-medium text-slate-900">{t.username ? `@${t.username}` : "Instagram user"}</p>
            <p className="line-clamp-3 text-sm text-slate-600">{t.caption || <span className="text-slate-400">(no caption)</span>}</p>
            <p className="text-xs text-slate-500">
              {fmtDateTime.format(new Date(t.timestamp))} · {fmtNum.format(t.likes)} likes · {fmtNum.format(t.comments)} comments
            </p>
            {t.permalink && (
              <a href={t.permalink} target="_blank" rel="noreferrer" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
                View on Instagram ↗
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
