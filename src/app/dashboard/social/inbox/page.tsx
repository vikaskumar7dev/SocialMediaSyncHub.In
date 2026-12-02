import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { getOwnedAccount } from "@/lib/meta/accounts";
import { UNLOCKABLE } from "@/lib/meta/config";
import { getThread } from "@/lib/meta/inbox";
import { getComments } from "@/lib/meta/content";
import { errorMessage } from "@/lib/meta/graph";
import { INBOX_TABS, getUnifiedInbox, type InboxItem, type InboxTab } from "@/lib/inbox-unified";
import { AccountAvatar, PlatformIcon, btn, fmtDateTime } from "@/components/social";
import { ReplyBox } from "./reply-box";
import { AutoRefresh } from "./auto-refresh";
import { InboxSkeleton, RowsSkeleton, Skeleton, SkeletonRegion } from "@/components/skeleton";
import { SearchBox } from "@/components/search-box";
import { CommentThread } from "../accounts/[id]/posts/[postId]/comment-thread";

export const metadata: Metadata = { title: "Inbox" };

type SP = PageProps<"/dashboard/social/inbox">["searchParams"];

const TAB_ICON: Record<Exclude<InboxTab, "all">, "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN" | null> = {
  messenger: "FACEBOOK",
  ig_dm: "INSTAGRAM",
  fb_comments: "FACEBOOK",
  ig_comments: "INSTAGRAM",
  yt_comments: "YOUTUBE",
  threads: "THREADS",
  li_comments: "LINKEDIN",
  whatsapp: null,
};

export default function InboxPage({ searchParams }: PageProps<"/dashboard/social/inbox">) {
  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Inbox</h1>
          <p className="mt-1 text-sm text-slate-500">Messages and comments from every account in the selected brand.</p>
        </div>
      </div>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading messages and comments from your accounts…">
            <InboxSkeleton />
          </SkeletonRegion>
        }
      >
        <InboxView searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const hrefFor = (tab: string, item?: string, extra = "") => `/dashboard/social/inbox?tab=${tab}${item ? `&item=${encodeURIComponent(item)}` : ""}${extra}`;

/** The list shows this many items, then "Show more" adds another batch. */
const LIST_STEP = 25;

async function InboxView({ searchParams }: { searchParams: SP }) {
  const user = await requireUser();
  const sp = await searchParams;
  const tab = (INBOX_TABS.some((t) => t.key === sp.tab) ? sp.tab : "all") as InboxTab;
  const refresh = sp.refresh === "1";

  const [data, fbConns] = await Promise.all([
    // Show whatever has arrived after ~3s; slower accounts keep loading and appear on the next refresh.
    getUnifiedInbox(user.id, { refresh, waitMs: 3_000 }),
    prisma.metaConnection.findMany({
      where: { userId: user.id, kind: "FACEBOOK" },
      select: { scopes: true },
    }),
  ]);
  const scopes = new Set(fbConns.flatMap((c) => c.scopes.split(",")));
  const dmLocked = fbConns.length > 0 && !UNLOCKABLE.inbox.scopes.some((s) => scopes.has(s));

  const counts = new Map<string, number>();
  for (const i of data.items) counts.set(i.channel, (counts.get(i.channel) ?? 0) + 1);
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 100) : "";
  const unreadOnly = sp.unread === "1";
  const show = Math.min(1000, Math.max(LIST_STEP, Number(sp.show) || LIST_STEP));
  const matching = data.items.filter(
    (i) =>
      (tab === "all" || i.channel === tab) &&
      (!unreadOnly || i.unread) &&
      (!q || `${i.author} ${i.text} ${i.accountLabel} ${i.postSnippet ?? ""}`.toLowerCase().includes(q)),
  );
  const visible = matching.slice(0, show);
  // Keep search / unread / list length when opening an item.
  const keep = `${q ? `&q=${encodeURIComponent(q)}` : ""}${unreadOnly ? "&unread=1" : ""}${show > LIST_STEP ? `&show=${show}` : ""}`;
  const loading = data.pending.length > 0;
  // Don't auto-open the top item while sources are still arriving (it would keep changing).
  const selectedKey = typeof sp.item === "string" ? sp.item : loading ? undefined : visible[0]?.key;
  const selected = data.items.find((i) => i.key === selectedKey) ?? null;
  const tabErrors = data.errors.filter((e) => tab === "all" || e.channel === tab);

  return (
    <div className="grid min-h-[38rem] overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200 lg:grid-cols-[13rem_22rem_1fr]">
      {/* Filters */}
      <nav className="border-b border-slate-200 bg-slate-50 p-2 lg:border-r lg:border-b-0" aria-label="Inbox filters">
        <ul className="flex gap-1 overflow-x-auto lg:flex-col">
          {INBOX_TABS.map((t) => {
            const n = t.key === "all" ? data.items.length : (counts.get(t.key) ?? 0);
            const icon = t.key === "all" ? null : TAB_ICON[t.key];
            return (
              <li key={t.key}>
                <Link
                  href={hrefFor(t.key)}
                  aria-current={tab === t.key ? "page" : undefined}
                  className={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-sm ${tab === t.key ? "bg-white font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:bg-white/70"}`}
                >
                  {icon ? (
                    <PlatformIcon platform={icon} className="h-4 w-4" />
                  ) : t.key === "whatsapp" ? (
                    <span className="grid h-4 w-4 place-items-center rounded bg-emerald-500 text-[9px] text-white">W</span>
                  ) : (
                    <span className="h-4 w-4 rounded bg-indigo-500" />
                  )}
                  <span className="whitespace-nowrap">{t.label}</span>
                  {n > 0 && <span className="ml-auto rounded-full bg-slate-200 px-1.5 text-[11px] tabular-nums text-slate-700">{n}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="mt-3 hidden px-2 text-[11px] text-slate-400 lg:block">
          {loading ? "Loading…" : <>Updated {new Date(data.loadedAt).toLocaleTimeString()}</>} ·{" "}
          <Link href={hrefFor(tab, undefined, "&refresh=1")} className="text-indigo-600 hover:underline">
            Refresh
          </Link>
        </div>
      </nav>

      {/* List */}
      <section className="max-h-[38rem] overflow-y-auto border-b border-slate-200 lg:border-r lg:border-b-0" aria-label="Conversations">
        {tab === "whatsapp" ? (
          <WhatsAppNote />
        ) : (
          <>
            {dmLocked && (tab === "all" || tab === "messenger" || tab === "ig_dm") && (
              <div className="m-3 rounded-lg bg-indigo-50 p-3 text-xs text-indigo-900 ring-1 ring-indigo-200">
                Direct messages are locked.{" "}
                <a href="/api/meta/connect?unlock=inbox" className="font-semibold underline">
                  Unlock Messenger &amp; Instagram DMs
                </a>
              </div>
            )}
            {loading && (
              <div className="m-3 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600 ring-1 ring-slate-200" role="status">
                <AutoRefresh href={hrefFor(tab, typeof sp.item === "string" ? sp.item : undefined, keep)} />
                <p className="flex items-center gap-2 font-medium text-slate-700">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" aria-hidden />
                  Still loading {data.pending.length} source{data.pending.length > 1 ? "s" : ""}. New items appear here automatically.
                </p>
                <p className="mt-1 truncate text-slate-500" title={data.pending.join(", ")}>
                  {data.pending.slice(0, 3).join(", ")}
                  {data.pending.length > 3 ? ` +${data.pending.length - 3} more` : ""}
                </p>
              </div>
            )}
            {tabErrors.length > 0 && (
              <details className="m-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-900 ring-1 ring-amber-200">
                <summary className="cursor-pointer font-medium">{tabErrors.length} source(s) couldn&apos;t be loaded</summary>
                <ul className="mt-1 space-y-0.5">
                  {tabErrors.map((e, i) => (
                    <li key={i}>
                      {e.account}: {e.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-100 bg-white/95 p-2 backdrop-blur">
              <SearchBox placeholder="Search name or text…" defaultValue={q} />
              <Link
                href={hrefFor(tab, undefined, `${q ? `&q=${encodeURIComponent(q)}` : ""}${unreadOnly ? "" : "&unread=1"}`)}
                aria-pressed={unreadOnly}
                className={`shrink-0 rounded-full px-2.5 py-1 text-xs ring-1 ${unreadOnly ? "bg-indigo-600 text-white ring-indigo-600" : "text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
              >
                Unread
              </Link>
            </div>
            {visible.length === 0 ? (
              loading ? (
                <RowsSkeleton rows={5} avatar />
              ) : (
                <p className="p-6 text-center text-sm text-slate-500">{q || unreadOnly ? "Nothing matches." : "Nothing here."}</p>
              )
            ) : (
              <ul className="divide-y divide-slate-100">
                {visible.map((i) => (
                  <li key={i.key}>
                    <Link
                      href={hrefFor(tab, i.key, keep)}
                      scroll={false}
                      className={`flex gap-3 px-3 py-2.5 ${i.key === selected?.key ? "bg-indigo-50" : "hover:bg-slate-50"}`}
                    >
                      <AccountAvatar name={i.accountLabel} pictureUrl={i.accountPicture} platform={i.platform} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className={`truncate text-sm ${i.unread ? "font-semibold text-slate-900" : "font-medium text-slate-800"}`}>{i.author}</span>
                          <span className="shrink-0 text-[11px] text-slate-400">{fmtDateTime.format(new Date(i.at))}</span>
                        </div>
                        <p className={`truncate text-xs ${i.hidden ? "text-slate-400 line-through" : "text-slate-600"}`}>{i.text || "(attachment)"}</p>
                        <p className="truncate text-[11px] text-slate-400">
                          {i.kind === "comment" ? "Comment" : "Message"} · {i.accountLabel}
                          {i.postSnippet && <> · on “{i.postSnippet}”</>}
                        </p>
                      </div>
                      {i.unread && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-600" aria-label="Unread" />}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {matching.length > visible.length && (
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 p-3 text-xs text-slate-500">
                <span>
                  {visible.length} of {matching.length}
                </span>
                <Link
                  href={hrefFor(tab, selected?.key, keep.replace(/&show=d+/, "") + `&show=${show + LIST_STEP}`)}
                  scroll={false}
                  className="rounded-md px-3 py-1.5 font-medium text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50"
                >
                  Show {Math.min(LIST_STEP, matching.length - visible.length)} more
                </Link>
              </div>
            )}
          </>
        )}
      </section>

      {/* Detail */}
      <section className="flex max-h-[38rem] min-h-[24rem] flex-col" aria-label="Conversation">
        {selected && tab !== "whatsapp" ? (
          <Suspense
            key={selected.key}
            fallback={
              <SkeletonRegion label="Loading conversation…" className="space-y-3 p-4">
                <div className="flex items-center gap-3">
                  <Skeleton className="h-9 w-9 rounded-full" />
                  <Skeleton className="h-4 w-40" />
                </div>
                <RowsSkeleton rows={4} />
              </SkeletonRegion>
            }
          >
            <Detail userId={user.id} item={selected} />
          </Suspense>
        ) : (
          <p className="m-auto p-6 text-sm text-slate-500">{tab === "whatsapp" ? "" : "Select a conversation or comment."}</p>
        )}
      </section>
    </div>
  );
}

function WhatsAppNote() {
  return (
    <div className="space-y-2 p-4 text-sm text-slate-600">
      <p className="font-medium text-slate-900">WhatsApp conversations</p>
      <p>
        WhatsApp&apos;s Cloud API doesn&apos;t let apps read message history; incoming messages are only delivered to a <strong>webhook</strong> as they arrive.
        Receiving them here needs a public HTTPS webhook (your production domain) registered in the WhatsApp settings.
      </p>
      <p>
        Today you can view numbers, templates and send approved templates on the{" "}
        <Link href="/dashboard/social/whatsapp" className="text-indigo-600 underline">
          WhatsApp
        </Link>{" "}
        page.
      </p>
    </div>
  );
}

async function Detail({ userId, item }: { userId: string; item: InboxItem }) {
  const acc = await getOwnedAccount(userId, item.accountId);
  if (!acc) return <p className="m-4 text-sm text-red-600">Account not found.</p>;

  if (item.kind === "message") {
    let t;
    try {
      t = await getThread(acc, item.ref);
    } catch (e) {
      return <p className="m-4 text-sm text-red-600">Couldn&apos;t load this conversation: {errorMessage(e)}</p>;
    }
    return (
      <>
        <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <AccountAvatar name={item.accountLabel} pictureUrl={item.accountPicture} platform={item.platform} size="sm" />
          <div>
            <p className="text-sm font-semibold text-slate-900">{t.recipient?.name ?? item.author}</p>
            <p className="text-[11px] text-slate-500">via {item.accountLabel}</p>
          </div>
        </header>
        <ol className="flex-1 space-y-2 overflow-y-auto p-4">
          {t.messages.map((m) => {
            const mine = t.me.includes(m.fromId);
            return (
              <li key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-800"}`}>
                  {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
                  {m.attachments.map((a, i) =>
                    a.url && a.type.startsWith("image") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={a.url} alt={a.name ?? ""} className="mt-1 max-h-48 rounded-lg" />
                    ) : (
                      <p key={i} className="mt-1 text-xs opacity-80">
                        📎 {a.name ?? a.type}
                      </p>
                    ),
                  )}
                  <p className={`mt-0.5 text-[10px] ${mine ? "text-indigo-200" : "text-slate-400"}`}>{fmtDateTime.format(new Date(m.createdAt))}</p>
                </div>
              </li>
            );
          })}
        </ol>
        {t.recipient &&
          (t.windowOpen ? (
            <ReplyBox
              accountId={acc.id}
              recipientId={t.recipient.id}
              conversationId={item.ref}
              thread={t.messages
                .filter((m) => m.text)
                .slice(-12)
                .map((m) => `${t.me.includes(m.fromId) ? "Us" : (t.recipient?.name ?? "Customer")}: ${m.text}`)
                .join("\n")}
            />
          ) : (
            <p className="border-t border-slate-100 px-4 py-3 text-xs text-amber-700">
              Meta only allows replies within 24 hours of the customer&apos;s last message. Reply from the app instead.
            </p>
          ))}
      </>
    );
  }

  // Comment: show it with its replies and the moderation tools.
  let comments;
  try {
    comments = await getComments(acc, item.ref);
  } catch (e) {
    return <p className="m-4 text-sm text-red-600">Couldn&apos;t load this comment: {errorMessage(e)}</p>;
  }
  const c = comments.find((x) => x.id === item.commentId);
  return (
    <>
      <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <AccountAvatar name={item.accountLabel} pictureUrl={item.accountPicture} platform={item.platform} size="sm" />
          <div>
            <p className="text-sm font-semibold text-slate-900">Comment on {item.accountLabel}</p>
            {item.postSnippet && <p className="max-w-md truncate text-[11px] text-slate-500">“{item.postSnippet}”</p>}
          </div>
        </div>
        <Link href={`/dashboard/social/accounts/${acc.id}/posts/${encodeURIComponent(item.ref)}`} className={btn.ghost}>
          Open post
        </Link>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        {c ? (
          <CommentThread comment={c} accountId={acc.id} postId={item.ref} postText={item.postSnippet ?? undefined} />
        ) : (
          <p className="text-sm text-slate-500">This comment is no longer available (it may have been deleted).</p>
        )}
      </div>
    </>
  );
}
