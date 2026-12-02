import Link from "next/link";
import type { ReactNode } from "react";
import type { OwnedAccount } from "@/lib/meta/accounts";
import { syncAccount } from "@/app/actions/social";
import { Alert } from "@/components/form";
import { ConfirmButton } from "@/components/confirm-button";
import { AccountAvatar, StatusBadge, btn, fmtNum } from "@/components/social";
import { AccountTabs } from "./account-tabs";

const PLATFORM_NAME = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", THREADS: "Threads", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" } as const;

/** Where to sign in again for this kind of account. */
function reconnectHref(acc: OwnedAccount) {
  if (acc.platform === "THREADS") return "/api/threads/connect";
  if (acc.platform === "YOUTUBE") return "/api/google/connect";
  if (acc.platform === "LINKEDIN") return "/api/linkedin/connect";
  if (acc.platform === "INSTAGRAM" && !acc.pageId) return "/api/instagram/connect";
  return "/api/meta/connect";
}

/** Header + tabs shared by an account's Overview, Audience and Tagged pages. */
export function AccountHeader({ acc, children }: { acc: OwnedAccount; children: ReactNode }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <AccountAvatar name={acc.name} pictureUrl={acc.pictureUrl} platform={acc.platform} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-xl font-semibold text-slate-900">{acc.name}</h1>
            <StatusBadge status={acc.status} />
          </div>
          <p className="text-sm text-slate-500">
            {acc.platform === "INSTAGRAM"
              ? `@${acc.username} · Instagram`
              : acc.platform === "LINKEDIN"
                ? `LinkedIn ${acc.category ?? "account"}${acc.username ? ` · linkedin.com/company/${acc.username}` : ""}`
                : `${acc.category ?? `${PLATFORM_NAME[acc.platform]}${acc.platform === "FACEBOOK" ? " Page" : ""}`}`}
            {acc.followers != null && <> · {fmtNum.format(acc.followers)} followers</>}
            {acc.mediaCount != null && <> · {fmtNum.format(acc.mediaCount)} posts</>}
          </p>
        </div>
        <div className="flex gap-2">
          <form action={syncAccount}>
            <input type="hidden" name="accountId" value={acc.id} />
            <ConfirmButton className={btn.secondary} pendingText="Syncing…">
              Sync
            </ConfirmButton>
          </form>
          <Link href="/dashboard/social/compose" className={btn.primary}>
            Create post
          </Link>
        </div>
      </div>

      <AccountTabs accountId={acc.id} platform={acc.platform} />

      {acc.status !== "ACTIVE" ? (
        <Alert>
          {acc.status === "EXPIRED" ? `${PLATFORM_NAME[acc.platform]} no longer accepts this account's access` : "This account is disconnected"}
          {acc.lastError ? `: ${acc.lastError}` : "."}{" "}
          <a href={reconnectHref(acc)} className="font-medium underline">
            Reconnect
          </a>{" "}
          or press Sync to retry.
        </Alert>
      ) : (
        children
      )}
    </>
  );
}
