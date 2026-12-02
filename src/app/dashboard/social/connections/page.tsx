import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { oauthRedirectUri } from "@/lib/meta/config";
import { threadsConfig, threadsRedirectUri } from "@/lib/meta/threads";
import { instagramLoginConfig, instagramRedirectUri, instagramUnifiedConfig, instagramUnifiedRedirectUri } from "@/lib/meta/instagram-login";
import { googleConfig, googleRedirectUri } from "@/lib/google/youtube";
import { LI_ORG_SCOPES, linkedinConfig, linkedinRedirectUri, linkedinScopes } from "@/lib/linkedin/api";
import { hasPublicBase, publicBaseUrl } from "@/lib/public-media";
import { disconnectMeta } from "@/app/actions/social";
import { ConfirmButton } from "@/components/confirm-button";
import { PageHeader, PlatformIcon, btn, fmtDate } from "@/components/social";
import { ConnectionsBanner } from "./banner";

import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Connections" };

export default function ConnectionsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Connections"
        description="Connect every platform you manage. Each login can bring in several accounts; you only need to connect once."
      />
      <Suspense>
        <ConnectionsBanner />
      </Suspense>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading connections…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <Connections />
      </Suspense>
    </div>
  );
}

type Card = {
  key: string;
  title: string;
  icons: ("FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN")[];
  description: string;
  connectHref: string | null;
  connectLabel: string;
  configured: boolean;
  setup: string[];
  kind: "FACEBOOK" | "THREADS" | "GOOGLE" | "INSTAGRAM" | "LINKEDIN";
};

async function Connections() {
  const user = await requireUser();
  const logins = await prisma.metaConnection.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      kind: true,
      fbUserName: true,
      createdAt: true,
      tokenExpiresAt: true,
      _count: { select: { accounts: true } },
    },
  });

  const liPages = linkedinScopes().includes("w_organization_social");
  const cards: Card[] = [
    {
      key: "facebook",
      kind: "FACEBOOK",
      title: "Facebook Pages + linked Instagram",
      icons: ["FACEBOOK", "INSTAGRAM"],
      description: "Pages you manage (in Business Suite or not) and the Instagram professional accounts linked to them. Unlocks Messenger and WhatsApp too.",
      connectHref: "/api/meta/connect",
      connectLabel: "Connect with Facebook",
      configured: true,
      setup: [`Facebook Login → Valid OAuth Redirect URIs: ${oauthRedirectUri()}`],
    },
    {
      key: "instagram",
      kind: "INSTAGRAM",
      title: "Instagram (without a Facebook Page)",
      icons: ["INSTAGRAM"],
      description: instagramUnifiedConfig()
        ? "Instagram Business or Creator accounts without a Facebook Page. Sign in with Instagram (or Facebook) and pick the accounts. Publishing, comments and insights."
        : "Instagram Business or Creator accounts that aren't linked to any Facebook Page. Publishing, comments, DMs and insights.",
      connectHref: instagramUnifiedConfig() || instagramLoginConfig() ? "/api/instagram/connect" : null,
      connectLabel: "Connect with Instagram",
      configured: !!(instagramUnifiedConfig() || instagramLoginConfig()),
      setup: instagramUnifiedConfig()
        ? [
            `Instagram use case → API setup with Unified login → 1. Configure your app → Register a new redirect URL: ${instagramUnifiedRedirectUri()} → Save.`,
            `Facebook Login for Business → Settings → Valid OAuth Redirect URIs: add ${instagramUnifiedRedirectUri()} too.`,
            "The Instagram account must be a Business/Creator account in a business portfolio. While the app is in Development mode, the person signing in needs a role on the app.",
            "If Meta won't accept localhost, set INSTAGRAM_REDIRECT_URL to your public https address + /api/instagram/callback and register that instead.",
          ]
        : instagramLoginConfig()
          ? [
              `Instagram use case → Business login settings → OAuth redirect URIs: ${instagramRedirectUri()}`,
              ...(hasPublicBase() ? [] : ["Set PUBLIC_BASE_URL to a public https address (Instagram rejects localhost)."]),
            ]
          : [
              "Meta app → Use cases → “Manage messaging & content on Instagram” → API setup with Unified login.",
              "Under “1. Configure your app”, copy the Configuration ID of the “Instagram Login Compatible” configuration into META_IG_CONFIG_ID and restart.",
              "(Older apps with “API setup with Instagram login”: set INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET instead.)",
            ],
    },
    {
      key: "threads",
      kind: "THREADS",
      title: "Threads",
      icons: ["THREADS"],
      description: "Your Threads profile: publish text, photo and video posts, manage replies, insights.",
      connectHref: threadsConfig() ? "/api/threads/connect" : null,
      connectLabel: "Connect Threads",
      configured: !!threadsConfig(),
      setup: threadsConfig()
        ? [`Threads use case → Settings → Redirect Callback URLs: ${threadsRedirectUri()}`]
        : ["Add the “Access the Threads API” use case and put its app ID/secret in THREADS_APP_ID / THREADS_APP_SECRET."],
    },
    {
      key: "youtube",
      kind: "GOOGLE",
      title: "YouTube",
      icons: ["YOUTUBE"],
      description: "Your YouTube channel(s): upload and schedule videos and Shorts, reply to and moderate comments, channel and video analytics.",
      connectHref: googleConfig() ? "/api/google/connect" : null,
      connectLabel: "Connect with Google",
      configured: !!googleConfig(),
      setup: googleConfig()
        ? [
            `Google Cloud → Credentials → your OAuth client → Authorized redirect URIs: ${googleRedirectUri()}`,
            "OAuth consent screen → Test users: add the Google account that owns the channel (while the app is in Testing).",
          ]
        : ["Create an OAuth client (Web application) in Google Cloud and set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET."],
    },
    {
      key: "linkedin",
      kind: "LINKEDIN",
      title: "LinkedIn",
      icons: ["LINKEDIN"],
      description: liPages
        ? "Your LinkedIn profile and the company Pages you administer: text, link, photo, multi-photo and video posts, comments and replies, Page analytics."
        : "Your LinkedIn profile: publish and schedule text, link, photo, multi-photo and video posts. Add the Community Management API for company Pages.",
      connectHref: linkedinConfig() ? "/api/linkedin/connect" : null,
      connectLabel: "Connect LinkedIn",
      configured: !!linkedinConfig(),
      setup: linkedinConfig()
        ? [
            `LinkedIn Developer Portal → your app → Auth → Authorized redirect URLs: ${linkedinRedirectUri()}`,
            `Requested permissions: ${linkedinScopes().join(" ")}`,
            ...(liPages
              ? []
              : [
                  `For company Pages: get the Community Management API approved, then set LINKEDIN_SCOPES="${linkedinScopes().join(" ")} ${LI_ORG_SCOPES}" and reconnect.`,
                ]),
          ]
        : [
            "linkedin.com/developers → Create app (link it to your company Page).",
            "Products tab → request “Sign In with LinkedIn using OpenID Connect” and “Share on LinkedIn”.",
            `Auth tab → add the redirect URL ${linkedinRedirectUri()}, then copy the Client ID / Secret into LINKEDIN_CLIENT_ID / LINKEDIN_CLIENT_SECRET and restart.`,
          ],
    },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        {cards.map((c) => {
          const mine = logins.filter((l) => l.kind === c.kind);
          return (
            <section key={c.key} className="flex flex-col rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <div className="flex items-start gap-3">
                <span className="flex -space-x-1">
                  {c.icons.map((i) => (
                    <PlatformIcon key={i} platform={i} className="h-7 w-7 rounded-md ring-2 ring-white" />
                  ))}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-slate-900">{c.title}</h2>
                  <p className="mt-0.5 text-sm text-slate-600">{c.description}</p>
                </div>
              </div>

              {mine.length > 0 && (
                <ul className="mt-4 divide-y divide-slate-100 rounded-lg ring-1 ring-slate-200">
                  {mine.map((l) => (
                    <li key={l.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
                      <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{l.fbUserName}</span>
                      <span className="text-xs text-slate-500">
                        {l._count.accounts} account
                        {l._count.accounts === 1 ? "" : "s"} · since {fmtDate.format(l.createdAt)}
                      </span>
                      <form action={disconnectMeta}>
                        <input type="hidden" name="connectionId" value={l.id} />
                        <ConfirmButton
                          className={btn.danger}
                          confirm={`Disconnect ${l.fbUserName}? Its accounts and their post history are removed from SocialMediaSyncHub.`}
                        >
                          Disconnect
                        </ConfirmButton>
                      </form>
                    </li>
                  ))}
                </ul>
              )}

              <details className="mt-3 text-xs text-slate-500" open={!c.configured}>
                <summary className="cursor-pointer font-medium text-slate-600">{c.configured ? "Setup checklist" : "Not set up yet: what to do"}</summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  {c.setup.map((s) => (
                    <li key={s} className="break-all">
                      {s}
                    </li>
                  ))}
                </ol>
              </details>

              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                {c.connectHref ? (
                  <a href={c.connectHref} className={btn.primary}>
                    {mine.length ? "Connect another" : c.connectLabel}
                  </a>
                ) : (
                  <span className={`${btn.secondary} cursor-not-allowed opacity-50`}>Set up first</span>
                )}
              </div>
            </section>
          );
        })}
      </div>

      <section className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold text-slate-900">Good to know</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            Facebook <strong>personal profiles</strong> can&apos;t be posted to by any app (Meta removed that in 2018). Use a Page.
          </li>
          <li>
            <strong>WhatsApp</strong> always needs a WhatsApp Business Account; unlock it on the{" "}
            <Link href="/dashboard/social/whatsapp" className="text-indigo-600 underline">
              WhatsApp
            </Link>{" "}
            page after connecting Facebook.
          </li>
          <li>
            Public address for Instagram/Threads media: <code className="rounded bg-slate-100 px-1 text-xs">{publicBaseUrl()}</code>{" "}
            {hasPublicBase() ? "(reachable by Meta)" : "(localhost — not reachable by Meta; set PUBLIC_BASE_URL)"}
          </li>
        </ul>
      </section>
    </div>
  );
}
