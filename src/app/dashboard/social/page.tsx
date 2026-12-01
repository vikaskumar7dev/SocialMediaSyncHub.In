import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { getActiveBrand } from "@/lib/brand";
import { oauthRedirectUri } from "@/lib/meta/config";
import { disconnectMeta, removeAccount, syncAccount, syncAllAccounts } from "@/app/actions/social";
import { ConfirmButton } from "@/components/confirm-button";
import { AccountAvatar, Card, EmptyState, PageHeader, StatusBadge, btn, fmtCompact, fmtDateTime } from "@/components/social";
import { ConnectBanner } from "./connect-banner";

import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Social accounts" };

export default function SocialAccountsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Social accounts"
        description="Connect your Facebook Pages and Instagram professional accounts. Only you can see and manage the accounts you connect."
        actions={
          <>
            <form action={syncAllAccounts}>
              <ConfirmButton className={btn.secondary} pendingText="Syncing…">
                Sync all
              </ConfirmButton>
            </form>
            {/* A plain link: this route redirects to facebook.com */}
            <a href="/api/meta/connect" className={btn.primary}>
              Connect Facebook &amp; Instagram
            </a>
          </>
        }
      />
      <Suspense>
        <ConnectBanner />
      </Suspense>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading accounts…">
            <CardGridSkeleton />
          </SkeletonRegion>
        }
      >
        <Accounts />
      </Suspense>
    </div>
  );
}

async function Accounts() {
  const user = await requireUser();
  // With a brand selected, only show that brand's accounts (and the logins that have some).
  const active = await getActiveBrand(user.id);
  const brandFilter = active ? { brandId: active.id === "none" ? null : active.id } : undefined;
  const connections = await prisma.metaConnection.findMany({
    where: {
      userId: user.id,
      accounts: brandFilter ? { some: brandFilter } : undefined,
    },
    orderBy: { createdAt: "asc" },
    include: {
      accounts: {
        where: brandFilter,
        orderBy: [{ platform: "asc" }, { name: "asc" }],
      },
    },
  });

  if (!connections.length) {
    return (
      <EmptyState
        title="No accounts connected yet"
        action={
          <a href="/api/meta/connect" className={btn.primary}>
            Connect Facebook &amp; Instagram
          </a>
        }
      >
        <p>You&apos;ll sign in with Facebook and choose which Pages to share. Instagram accounts linked to those Pages are added automatically.</p>
        <SetupHelp />
      </EmptyState>
    );
  }

  return (
    <div className="space-y-4">
      {connections.map((c) => (
        <Card
          key={c.id}
          title={
            <span>
              {c.kind === "THREADS" ? "Threads login" : "Facebook login"}: <span className="font-normal text-slate-600">{c.fbUserName}</span>
            </span>
          }
          actions={
            <div className="flex items-center gap-1">
              <a href={c.kind === "THREADS" ? "/api/threads/connect" : "/api/meta/connect?rerequest=1"} className={btn.ghost}>
                Update permissions
              </a>
              <form action={disconnectMeta}>
                <input type="hidden" name="connectionId" value={c.id} />
                <ConfirmButton
                  className={btn.danger}
                  confirm={`Disconnect ${c.fbUserName}? All its accounts and scheduled posts will be removed from SocialMediaSyncHub.`}
                >
                  Disconnect
                </ConfirmButton>
              </form>
            </div>
          }
        >
          {c.accounts.length === 0 ? (
            <p className="px-5 py-6 text-sm text-slate-500">
              No Pages were shared with SocialMediaSyncHub. Use <span className="font-medium">Update permissions</span> and select your Pages.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {c.accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-3.5">
                  <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/dashboard/social/accounts/${a.id}`} className="font-medium text-slate-900 hover:text-indigo-600">
                      {a.name}
                    </Link>
                    <p className="truncate text-xs text-slate-500">
                      {a.platform === "INSTAGRAM" ? `@${a.username ?? "instagram"}` : (a.category ?? "Facebook Page")}
                      {a.lastSyncedAt && <> · synced {fmtDateTime.format(a.lastSyncedAt)}</>}
                    </p>
                    {a.status !== "ACTIVE" && a.lastError && <p className="mt-0.5 text-xs text-amber-700">{a.lastError}</p>}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold tabular-nums text-slate-900">{a.followers != null ? fmtCompact.format(a.followers) : "—"}</p>
                    <p className="text-xs text-slate-500">followers</p>
                  </div>
                  <StatusBadge status={a.status} />
                  <div className="flex items-center gap-1">
                    <Link href={`/dashboard/social/accounts/${a.id}`} className={btn.ghost}>
                      Open
                    </Link>
                    <form action={syncAccount}>
                      <input type="hidden" name="accountId" value={a.id} />
                      <ConfirmButton className={btn.ghost} pendingText="…">
                        Sync
                      </ConfirmButton>
                    </form>
                    <form action={removeAccount}>
                      <input type="hidden" name="accountId" value={a.id} />
                      <ConfirmButton className={btn.danger} confirm={`Remove ${a.name} and its post history from SocialMediaSyncHub?`}>
                        Remove
                      </ConfirmButton>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      <SetupHelp />
    </div>
  );
}

function SetupHelp() {
  return (
    <details className="mx-auto mt-6 max-w-2xl rounded-lg bg-slate-50 p-4 text-left text-xs text-slate-600 ring-1 ring-slate-200">
      <summary className="cursor-pointer font-medium text-slate-700">Meta app setup checklist</summary>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5">
        <li>
          In the Meta App Dashboard add <strong>Facebook Login</strong> and set Valid OAuth Redirect URI to{" "}
          <code className="rounded bg-white px-1 py-0.5 ring-1 ring-slate-200">{oauthRedirectUri()}</code>
        </li>
        <li>While the app is in Development mode, only people with a role on the app (admin/developer/tester) can connect.</li>
        <li>Instagram accounts must be Business or Creator accounts linked to a Facebook Page.</li>
        <li>For other users, submit the permissions for App Review and switch the app to Live.</li>
      </ol>
    </details>
  );
}
