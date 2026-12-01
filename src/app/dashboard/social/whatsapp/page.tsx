import { Suspense } from "react";
import type { Metadata } from "next";
import { requireUser } from "@/lib/dal";
import { UNLOCKABLE } from "@/lib/meta/config";
import { listWhatsApp, userFacebookToken } from "@/lib/meta/whatsapp";
import { errorMessage } from "@/lib/meta/graph";
import { PageHeader, btn } from "@/components/social";
import { Skeleton, SkeletonRegion } from "@/components/skeleton";
import { WhatsAppWorkspace } from "./workspace";

export const metadata: Metadata = { title: "WhatsApp Business" };

export default function WhatsAppPage({ searchParams }: PageProps<"/dashboard/social/whatsapp">) {
  return (
    <div className="w-full space-y-3">
      <PageHeader title="WhatsApp Business" description="Numbers, message templates and your business profile. Send approved templates to customers." />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading WhatsApp…" className="space-y-3">
            <div className="grid gap-px overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200 lg:h-[calc(100dvh-9.5rem)] lg:min-h-[30rem] lg:grid-cols-[15rem_1fr_21rem]">
              <div className="space-y-2 bg-slate-50 p-2">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-10 w-full rounded-lg" />
                ))}
              </div>
              <div className="space-y-2 bg-white p-3">
                <Skeleton className="h-8 w-1/2" />
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
              <div className="space-y-2 bg-white p-3">
                <Skeleton className="h-7 w-full" />
                <Skeleton className="h-40 w-full rounded-lg" />
              </div>
            </div>
          </SkeletonRegion>
        }
      >
        <WhatsAppView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

/** Compact notice used for every "can't show WhatsApp yet" state. */
function Notice({ title, children, action, tone = "slate" }: { title: string; children?: React.ReactNode; action?: React.ReactNode; tone?: "slate" | "amber" | "red" }) {
  const tones = {
    slate: "bg-white ring-slate-200",
    amber: "bg-amber-50 ring-amber-200",
    red: "bg-red-50 ring-red-200",
  };
  return (
    <div className={`flex flex-wrap items-start gap-3 rounded-xl px-4 py-3 shadow-sm ring-1 ${tones[tone]}`}>
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-emerald-500 text-sm font-bold text-white" aria-hidden>
        W
      </span>
      <div className="min-w-0 flex-1 text-[13px] text-slate-600">
        <p className="font-semibold text-slate-900">{title}</p>
        {children}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

function UnlockNotice({ error }: { error?: string }) {
  const u = UNLOCKABLE.whatsapp;
  return (
    <Notice
      title="Unlock WhatsApp Business"
      tone={error ? "amber" : "slate"}
      action={
        <a href="/api/meta/connect?unlock=whatsapp" className={btn.primary}>
          Unlock WhatsApp
        </a>
      }
    >
      {error && <p className="mt-0.5 text-amber-800">{error}</p>}
      <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-xs">
        <li>{u.setup}</li>
        <li>Click Unlock and choose your WhatsApp Business Account on Facebook.</li>
      </ol>
      <p className="mt-1 text-[11px] text-slate-400">
        Permissions:{" "}
        {u.scopes.map((s) => (
          <code key={s} className="mr-1 rounded bg-slate-100 px-1">
            {s}
          </code>
        ))}
      </p>
    </Notice>
  );
}

async function WhatsAppView({ searchParams }: { searchParams: PageProps<"/dashboard/social/whatsapp">["searchParams"] }) {
  const user = await requireUser();
  const sp = await searchParams;
  const fb = await userFacebookToken(user.id);
  if (sp.error) return <UnlockNotice error={`Couldn't unlock: ${String(sp.error)}`} />;
  if (!fb)
    return (
      <Notice
        title="Connect Facebook first"
        action={
          <a href="/api/meta/connect" className={btn.primary}>
            Connect Facebook
          </a>
        }
      >
        WhatsApp Business is managed through your Facebook login.
      </Notice>
    );
  if (!fb.scopes.includes("whatsapp_business_management")) return <UnlockNotice />;

  let wabas;
  try {
    wabas = await listWhatsApp(fb.token);
  } catch (e) {
    return <UnlockNotice error={`Couldn't load WhatsApp accounts: ${errorMessage(e)}`} />;
  }
  if (!wabas.length) {
    return (
      <Notice
        title="No WhatsApp Business Accounts found"
        action={
          <a href="/api/meta/connect?unlock=whatsapp" className={btn.secondary}>
            Share an account
          </a>
        }
      >
        None of your Business portfolios shares a WhatsApp Business Account with this app. Add one in Meta Business Suite, then share it here.
      </Notice>
    );
  }
  const canSend = fb.scopes.includes("whatsapp_business_messaging");

  return <WhatsAppWorkspace wabas={wabas} canSend={canSend} initialAccount={typeof sp.account === "string" ? sp.account : undefined} />;
}
