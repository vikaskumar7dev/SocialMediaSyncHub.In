import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { FEATURES, PERMISSIONS, getConnectionDetails } from "@/lib/meta/account-center";
import { disconnectMeta } from "@/app/actions/social";
import { UNLOCKABLE } from "@/lib/meta/config";
import { threadsConfig, threadsRedirectUri } from "@/lib/meta/threads";
import { ConfirmButton } from "@/components/confirm-button";
import { Card, EmptyState, PageHeader, btn, fmtDate } from "@/components/social";

import { RowsSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Meta account" };

const TASK_LABELS: Record<string, string> = {
  MANAGE: "Full control",
  CREATE_CONTENT: "Create content",
  MODERATE: "Moderate",
  MESSAGING: "Messaging",
  ADVERTISE: "Advertise",
  ANALYZE: "Analyze",
  VIEW_MONETIZATION_INSIGHTS: "Monetization insights",
  MANAGE_LEADS: "Leads",
  PROFILE_PLUS_FULL_CONTROL: "Full control",
  PROFILE_PLUS_CREATE_CONTENT: "Create content",
  PROFILE_PLUS_MODERATE: "Moderate",
  PROFILE_PLUS_ANALYZE: "Analyze",
};

const STATUS: Record<string, { label: string; cls: string }> = {
  granted: { label: "✓ Granted", cls: "text-emerald-700" },
  declined: { label: "✕ Declined", cls: "text-red-600" },
  expired: { label: "! Expired", cls: "text-amber-700" },
  missing: { label: "– Not granted", cls: "text-amber-700" },
  not_requested: { label: "Not requested", cls: "text-slate-400" },
};

export default function MetaAccountPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Meta account"
        description="Your connected Facebook login, what SocialMediaSyncHub is allowed to do with it, and which Meta features the portal supports."
        actions={
          <a href="/api/meta/connect?rerequest=1" className={btn.primary}>
            Review permissions on Facebook
          </a>
        }
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading Meta account…">
            <RowsSkeleton rows={8} />
          </SkeletonRegion>
        }
      >
        <Connections />
      </Suspense>
    </div>
  );
}

async function Connections() {
  const user = await requireUser();
  const connections = await prisma.metaConnection.findMany({
    where: { userId: user.id, kind: "FACEBOOK" },
    orderBy: { createdAt: "asc" },
  });

  if (!connections.length) {
    return (
      <EmptyState
        title="No Meta account connected"
        action={
          <a href="/api/meta/connect" className={btn.primary}>
            Connect Facebook &amp; Instagram
          </a>
        }
      >
        Connect your Facebook login to manage your Pages and Instagram accounts.
      </EmptyState>
    );
  }

  const [details, threadsConn] = await Promise.all([
    Promise.all(connections.map((c) => getConnectionDetails(c.userTokenEnc))),
    prisma.metaConnection.findFirst({
      where: { userId: user.id, kind: "THREADS" },
      select: { fbUserName: true },
    }),
  ]);
  const threadsConnected = !!threadsConn;
  const threadsStatus = threadsConn ? `Connected as ${threadsConn.fbUserName}` : threadsConfig() ? "Ready to connect" : "Not configured";
  const granted = new Set(details.flatMap((d) => d.permissions.filter((p) => p.status === "granted").map((p) => p.key)));

  return (
    <div className="space-y-5">
      {connections.map((c, i) => {
        const d = details[i];
        const daysLeft = d.token.dataAccessDaysLeft;
        const missing = d.permissions.filter((p) => p.status === "declined" || p.status === "missing" || p.status === "expired");
        return (
          <div key={c.id} className="space-y-4">
            <Card>
              <div className="flex flex-wrap items-center gap-4 p-5">
                {d.profile?.pictureUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.profile.pictureUrl} alt="" className="h-16 w-16 rounded-full ring-1 ring-slate-200" />
                ) : (
                  <span className="grid h-16 w-16 place-items-center rounded-full bg-slate-200 text-xl font-semibold text-slate-600">{c.fbUserName[0]}</span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-semibold text-slate-900">{d.profile?.name ?? c.fbUserName}</p>
                  <p className="text-sm text-slate-500">
                    Facebook login · ID {c.fbUserId} · connected {fmtDate.format(c.createdAt)}
                  </p>
                  <p className="mt-1 text-sm">
                    {d.token.valid ? (
                      <span className="font-medium text-emerald-700">● Access is working</span>
                    ) : (
                      <span className="font-medium text-red-600">
                        ● Access is broken
                        {d.token.error ? `: ${d.token.error}` : ""}
                      </span>
                    )}
                    <span className="text-slate-500">
                      {" · "}
                      {d.token.expiresAt ? `token expires ${fmtDate.format(d.token.expiresAt)}` : "token does not expire"}
                      {d.token.dataAccessExpiresAt && (
                        <>
                          {" · "}
                          <span className={daysLeft !== null && daysLeft < 14 ? "font-medium text-amber-700" : ""}>
                            data access until {fmtDate.format(d.token.dataAccessExpiresAt)}
                            {daysLeft !== null && ` (${daysLeft} days)`}
                          </span>
                        </>
                      )}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href="/api/meta/connect" className={btn.secondary}>
                    Reconnect
                  </a>
                  <form action={disconnectMeta}>
                    <input type="hidden" name="connectionId" value={c.id} />
                    <ConfirmButton
                      className={`${btn.secondary} text-red-600`}
                      confirm={`Disconnect ${c.fbUserName}? This revokes SocialMediaSyncHub's access on Facebook and removes its accounts and post history here.`}
                    >
                      Disconnect
                    </ConfirmButton>
                  </form>
                </div>
              </div>
              {daysLeft !== null && daysLeft < 14 && (
                <p className="border-t border-amber-200 bg-amber-50 px-5 py-2 text-sm text-amber-800">
                  Meta requires you to log in again every 90 days. Press <strong>Reconnect</strong> before {fmtDate.format(d.token.dataAccessExpiresAt!)} to
                  keep publishing and reports working.
                </p>
              )}
              {d.errors.length > 0 && (
                <ul className="border-t border-slate-100 px-5 py-2 text-xs text-amber-700">
                  {d.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              <Card
                title="Permissions"
                actions={
                  missing.length > 0 && (
                    <a href="/api/meta/connect?rerequest=1" className="text-xs font-medium text-indigo-600 hover:text-indigo-500">
                      Grant {missing.length} missing
                    </a>
                  )
                }
              >
                <ul className="divide-y divide-slate-100">
                  {d.permissions
                    .filter((p) => p.status !== "not_requested" || PERMISSIONS.some((x) => x.key === p.key))
                    .map((p) => {
                      const info = PERMISSIONS.find((x) => x.key === p.key);
                      const targets = d.granularTargets[p.key];
                      return (
                        <li key={p.key} className="flex items-start justify-between gap-3 px-4 py-2.5">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-900">{info?.label ?? p.key}</p>
                            <p className="text-xs text-slate-500">
                              <code className="text-[11px]">{p.key}</code>
                              {info && <> · {info.unlocks}</>}
                              {targets && (
                                <>
                                  {" "}
                                  · limited to {targets.length} selected asset
                                  {targets.length > 1 ? "s" : ""}
                                </>
                              )}
                            </p>
                          </div>
                          <span className={`shrink-0 text-xs font-medium ${STATUS[p.status].cls}`}>{STATUS[p.status].label}</span>
                        </li>
                      );
                    })}
                </ul>
              </Card>

              <div className="space-y-4">
                <Card title={`Pages & your role (${d.pages.length})`}>
                  {d.pages.length === 0 ? (
                    <p className="p-4 text-sm text-slate-500">No Pages shared with SocialMediaSyncHub.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {d.pages.map((p) => (
                        <li key={p.id} className="px-4 py-2.5">
                          <p className="text-sm font-medium text-slate-900">
                            {p.name}
                            {p.instagram && <span className="ml-2 text-xs font-normal text-pink-600">+ Instagram @{p.instagram}</span>}
                          </p>
                          <p className="mt-1 flex flex-wrap gap-1">
                            {p.tasks.length ? (
                              [...new Set(p.tasks.map((t) => TASK_LABELS[t] ?? t))].map((t) => (
                                <span key={t} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  {t}
                                </span>
                              ))
                            ) : (
                              <span className="text-xs text-slate-400">{p.category}</span>
                            )}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card title={`Business portfolios (${d.businesses.length})`}>
                  {d.businesses.length === 0 ? (
                    <p className="p-4 text-sm text-slate-500">
                      {granted.has("business_management")
                        ? "No Business portfolios found for this login."
                        : "Grant business_management to see Business portfolios."}
                    </p>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {d.businesses.map((b) => (
                        <li key={b.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                          <span className="font-medium text-slate-900">{b.name}</span>
                          <span className="text-xs text-slate-500">{b.verification ? b.verification.replace(/_/g, " ") : "—"}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          </div>
        );
      })}

      <MoreProducts granted={granted} threadsConnected={threadsConnected} threadsStatus={threadsStatus} />

      <Card title="Meta features in SocialMediaSyncHub">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Feature</th>
                <th className="px-4 py-2.5">In portal</th>
                <th className="px-4 py-2.5">Permissions</th>
                <th className="px-4 py-2.5">For you</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {FEATURES.map((f) => {
                const lacking = f.permissions.filter((p) => !granted.has(p));
                // Features with alternatives (FB or IG permission) count as usable if any one is granted.
                const usable =
                  f.implemented && (f.unlock === "threads" ? threadsConnected : f.permissions.length === 0 || lacking.length < f.permissions.length);
                const unlockHref =
                  f.unlock === "threads" ? "/api/threads/connect" : f.unlock ? `/api/meta/connect?unlock=${f.unlock}` : "/api/meta/connect?rerequest=1";
                return (
                  <tr key={f.name}>
                    <td className="px-4 py-3">
                      {f.href ? (
                        <Link href={f.href} className="font-medium text-slate-900 hover:text-indigo-600">
                          {f.name}
                        </Link>
                      ) : (
                        <span className="font-medium text-slate-900">{f.name}</span>
                      )}
                      <p className="text-xs text-slate-500">{f.description}</p>
                      {f.note && <p className="text-xs text-amber-700">{f.note}</p>}
                    </td>
                    <td className="px-4 py-3">
                      {f.implemented ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">Available</span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500 ring-1 ring-slate-200">Not yet</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {f.permissions.length === 0 && <span className="text-xs text-slate-400">None</span>}
                        {f.permissions.map((p) => (
                          <code
                            key={p}
                            className={`rounded px-1 py-0.5 text-[11px] ${granted.has(p) ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                          >
                            {p}
                          </code>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {!f.implemented ? (
                        <span className="text-slate-400">—</span>
                      ) : usable ? (
                        <span className="font-medium text-emerald-700">✓ Ready</span>
                      ) : (
                        <a href={unlockHref} className="font-medium text-amber-700 underline">
                          {f.unlock === "threads" ? "Connect" : f.unlock ? "Unlock" : "Grant permission"}
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          While the Meta app is in Development mode, only people with a role on the app can connect. To open SocialMediaSyncHub to everyone, each permission
          above needs Advanced Access through Meta App Review.
        </p>
      </Card>
    </div>
  );
}

function MoreProducts({ granted, threadsConnected, threadsStatus }: { granted: Set<string>; threadsConnected: boolean; threadsStatus: string }) {
  const products = [
    {
      key: "inbox",
      name: UNLOCKABLE.inbox.title,
      description: "Answer Messenger and Instagram DMs from one inbox.",
      scopes: [...UNLOCKABLE.inbox.scopes],
      ready: UNLOCKABLE.inbox.scopes.some((s) => granted.has(s)),
      href: "/dashboard/social/inbox",
      action: "/api/meta/connect?unlock=inbox",
      setup: UNLOCKABLE.inbox.setup,
    },
    {
      key: "whatsapp",
      name: UNLOCKABLE.whatsapp.title,
      description: "Numbers, quality rating, templates and template messages.",
      scopes: [...UNLOCKABLE.whatsapp.scopes],
      ready: granted.has("whatsapp_business_management"),
      href: "/dashboard/social/whatsapp",
      action: "/api/meta/connect?unlock=whatsapp",
      setup: UNLOCKABLE.whatsapp.setup,
    },
    {
      key: "threads",
      name: "Threads",
      description: "Publish and schedule Threads posts, manage replies, see insights.",
      scopes: ["threads_basic", "threads_content_publish", "threads_manage_insights", "threads_manage_replies"],
      ready: threadsConnected,
      href: "/dashboard/social",
      action: "/api/threads/connect",
      setup: threadsConfig()
        ? `Add ${threadsRedirectUri()} as a Redirect Callback URL in the Threads use case settings.`
        : "Add the “Access the Threads API” use case to your Meta app, then put its Threads app ID and secret in THREADS_APP_ID / THREADS_APP_SECRET and restart.",
      status: threadsStatus,
      disabled: !threadsConfig(),
    },
  ];

  return (
    <section id="threads" className="space-y-3">
      <h2 className="text-base font-semibold text-slate-900">More Meta products</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {products.map((p) => (
          <div key={p.key} className="flex flex-col rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start justify-between gap-2">
              <h3 className="font-semibold text-slate-900">{p.name}</h3>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                  p.ready ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-slate-100 text-slate-500 ring-slate-200"
                }`}
              >
                {p.ready ? "Unlocked" : "Locked"}
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">{p.description}</p>
            {"status" in p && p.status && <p className="mt-1 text-xs text-slate-500">{p.status}</p>}
            <div className="mt-2 flex flex-wrap gap-1">
              {p.scopes.map((s) => (
                <code
                  key={s}
                  className={`rounded px-1 py-0.5 text-[10px] ${granted.has(s) || p.ready ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}
                >
                  {s}
                </code>
              ))}
            </div>
            {!p.ready && <p className="mt-2 text-xs text-slate-500">{p.setup}</p>}
            <div className="mt-auto pt-4">
              {p.ready ? (
                <Link href={p.href} className={btn.secondary}>
                  Open
                </Link>
              ) : "disabled" in p && p.disabled ? (
                <span className={`${btn.secondary} cursor-not-allowed opacity-50`}>Set up first</span>
              ) : (
                <a href={p.action} className={btn.primary}>
                  {p.key === "threads" ? "Connect Threads" : "Unlock"}
                </a>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
