import "server-only";
import { prisma } from "./db";
import { accountScope } from "./brand";
import { getOwnedAccount, type OwnedAccount } from "./meta/accounts";
import { listConversations } from "./meta/inbox";
import { getComments, getFeed } from "./meta/content";
import { errorMessage } from "./meta/graph";
import { commentThreads, mapYtComment } from "./google/youtube";

export const INBOX_TABS = [
  { key: "all", label: "All" },
  { key: "messenger", label: "Messenger" },
  { key: "ig_dm", label: "Instagram DMs" },
  { key: "fb_comments", label: "Facebook comments" },
  { key: "ig_comments", label: "Instagram comments" },
  { key: "yt_comments", label: "YouTube comments" },
  { key: "threads", label: "Threads replies" },
  { key: "li_comments", label: "LinkedIn comments" },
  { key: "whatsapp", label: "WhatsApp" },
] as const;
export type InboxTab = (typeof INBOX_TABS)[number]["key"];
type Channel = Exclude<InboxTab, "all">;

export type InboxItem = {
  /** url-safe id: kind~accountId~ref */
  key: string;
  channel: Channel;
  kind: "message" | "comment";
  accountId: string;
  accountLabel: string;
  accountPicture: string | null;
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  author: string;
  text: string;
  at: string;
  unread: boolean;
  /** messages: conversation id; comments: post id */
  ref: string;
  commentId?: string;
  postSnippet?: string;
  hidden?: boolean;
};

export type InboxResult = {
  items: InboxItem[];
  errors: { account: string; channel: string; message: string }[];
  loadedAt: number;
  /** Sources still being fetched ("@brand · Instagram comments"). Empty when everything has arrived. */
  pending: string[];
};

/** One in-flight or finished load of a user's inbox. Sources add to it as they answer. */
type Load = {
  items: InboxItem[];
  errors: InboxResult["errors"];
  pending: Map<number, string>;
  startedAt: number;
  doneAt: number | null;
  done: Promise<void>;
};

const TIMEOUT_MS = 15_000;
function timed<T>(p: Promise<T>, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, r) => setTimeout(() => r(new Error(`${label} took too long (Meta/Google didn't answer in time)`)), TIMEOUT_MS)),
  ]);
}

const label = (a: OwnedAccount) => (a.platform !== "FACEBOOK" && a.platform !== "YOUTUBE" && a.username ? `@${a.username}` : a.name);

const CHANNEL_NAME: Record<Channel, string> = {
  messenger: "Messenger",
  ig_dm: "Instagram DMs",
  fb_comments: "Facebook comments",
  ig_comments: "Instagram comments",
  yt_comments: "YouTube comments",
  threads: "Threads replies",
  li_comments: "LinkedIn comments",
  whatsapp: "WhatsApp",
};

// Per-user loads: finished ones double as a short cache so switching tabs is instant.
const loads = new Map<string, Load>();
const CACHE_MS = 60_000;
/** A "Refresh" right after a finished load reuses it (stops double clicks / auto-refresh from refetching). */
const MIN_REFRESH_GAP_MS = 5_000;

function snapshot(l: Load): InboxResult {
  return {
    items: [...l.items].sort((x, y) => y.at.localeCompare(x.at)),
    errors: [...l.errors],
    loadedAt: l.doneAt ?? Date.now(),
    pending: [...l.pending.values()],
  };
}

/**
 * The unified inbox. Waits at most `waitMs` for sources; whatever has arrived by then is returned
 * with the rest listed in `pending`, and keeps loading in the background so the next call has more.
 */
export async function getUnifiedInbox(userId: string, opts: { refresh?: boolean; waitMs?: number } = {}): Promise<InboxResult> {
  const scope = await accountScope(userId);
  const key = `${userId}:${JSON.stringify(scope)}`;
  const now = Date.now();
  let load = loads.get(key);
  const reusable =
    load &&
    (load.doneAt === null || // still loading: join it
      (opts.refresh ? now - load.doneAt < MIN_REFRESH_GAP_MS : now - load.doneAt < CACHE_MS));
  if (!reusable) {
    load = startLoad(userId, scope);
    loads.set(key, load);
  }
  const l = load!;
  if (l.doneAt === null) {
    const waitMs = opts.waitMs ?? 4_000;
    await Promise.race([l.done, new Promise((r) => setTimeout(r, waitMs))]);
  }
  return snapshot(l);
}

function startLoad(userId: string, scope: Awaited<ReturnType<typeof accountScope>>): Load {
  const load: Load = { items: [], errors: [], pending: new Map(), startedAt: Date.now(), doneAt: null, done: Promise.resolve() };
  load.done = runLoad(userId, scope, load)
    .catch((e) => void load.errors.push({ account: "Inbox", channel: "all", message: errorMessage(e) }))
    .finally(() => {
      load.pending.clear();
      load.doneAt = Date.now();
    });
  return load;
}

async function runLoad(userId: string, scope: Awaited<ReturnType<typeof accountScope>>, load: Load) {
  const rows = await prisma.socialAccount.findMany({
    where: { ...scope, status: "ACTIVE" },
    select: { id: true },
  });
  const accounts = (await Promise.all(rows.map((r) => getOwnedAccount(userId, r.id)))).filter((a): a is OwnedAccount => !!a);
  const fbConn = await prisma.metaConnection.findMany({
    where: { userId, kind: "FACEBOOK" },
    select: { scopes: true },
  });
  const fbScopes = new Set(fbConn.flatMap((c) => c.scopes.split(",")));

  const { items, errors } = load;
  let nextId = 0;
  /** Track a source while it loads so the page can say what's still coming. */
  const track = <T>(name: string, p: Promise<T>) => {
    const id = nextId++;
    load.pending.set(id, name);
    return p.finally(() => load.pending.delete(id));
  };
  const base = (a: OwnedAccount) => ({
    accountId: a.id,
    accountLabel: label(a),
    accountPicture: a.pictureUrl,
    platform: a.platform,
  });

  const jobs: Promise<void>[] = [];
  for (const a of accounts) {
    // ── Direct messages ──
    const dmChannel: Channel | null = a.platform === "FACEBOOK" ? "messenger" : a.platform === "INSTAGRAM" ? "ig_dm" : null;
    const dmAllowed =
      a.platform === "FACEBOOK"
        ? fbScopes.has("pages_messaging")
        : a.platform === "INSTAGRAM"
          ? a.pageId
            ? fbScopes.has("instagram_manage_messages")
            : true
          : false;
    if (dmChannel && dmAllowed) {
      jobs.push(
        track(`${label(a)} · ${CHANNEL_NAME[dmChannel]}`, timed(listConversations(a, 15), "Messages"))
          .then((list) => {
            for (const c of list) {
              items.push({
                ...base(a),
                key: `m~${a.id}~${c.id}`,
                channel: dmChannel,
                kind: "message",
                author: c.participant.name,
                text: `${c.lastFromMe ? "You: " : ""}${c.snippet}`,
                at: c.updatedAt,
                unread: c.unread > 0,
                ref: c.id,
              });
            }
          })
          .catch(
            (e) =>
              void errors.push({
                account: label(a),
                channel: dmChannel,
                message: errorMessage(e),
              }),
          ),
      );
    }

    // ── Comments ──
    const cChannel: Channel =
      a.platform === "FACEBOOK"
        ? "fb_comments"
        : a.platform === "INSTAGRAM"
          ? "ig_comments"
          : a.platform === "YOUTUBE"
            ? "yt_comments"
            : a.platform === "LINKEDIN"
              ? "li_comments"
              : "threads";
    if (a.platform === "YOUTUBE") {
      // One call returns the latest comments across the whole channel.
      jobs.push(
        track(
          `${label(a)} · ${CHANNEL_NAME[cChannel]}`,
          timed(
            commentThreads(a.token, {
              allThreadsRelatedToChannelId: a.externalId,
              maxResults: 30,
            }),
            "YouTube comments",
          ),
        )
          .then((threads) => {
            for (const t of threads) {
              const c = mapYtComment(t.snippet.topLevelComment, a.externalId);
              items.push({
                ...base(a),
                key: `c~${a.id}~${t.snippet.videoId ?? ""}|${c.id}`,
                channel: cChannel,
                kind: "comment",
                author: c.author,
                text: c.text,
                at: c.createdAt,
                unread: false,
                ref: t.snippet.videoId ?? "",
                commentId: c.id,
                hidden: c.hidden,
              });
            }
          })
          .catch(
            (e) =>
              void errors.push({
                account: label(a),
                channel: cChannel,
                message: errorMessage(e),
              }),
          ),
      );
    } else {
      jobs.push(
        track(
          `${label(a)} · ${CHANNEL_NAME[cChannel]}`,
          timed(
            (async () => {
              const posts = (await getFeed(a, 10)).filter((p) => p.comments > 0).slice(0, 5);
              const lists = await Promise.all(
                posts.map((p) =>
                  getComments(a, p.id)
                    .then((cs) => ({ p, cs }))
                    .catch(() => ({ p, cs: [] })),
                ),
              );
              for (const { p, cs } of lists) {
                for (const c of cs.slice(0, 15)) {
                  items.push({
                    ...base(a),
                    key: `c~${a.id}~${p.id}|${c.id}`,
                    channel: cChannel,
                    kind: "comment",
                    author: c.author,
                    text: c.text,
                    at: c.createdAt,
                    unread: false,
                    ref: p.id,
                    commentId: c.id,
                    postSnippet: p.text.slice(0, 80),
                    hidden: c.hidden,
                  });
                }
              }
            })(),
            "Comments",
          ),
        ).catch(
          (e) =>
            void errors.push({
              account: label(a),
              channel: cChannel,
              message: errorMessage(e),
            }),
        ),
      );
    }
  }
  await Promise.all(jobs);
}

/** Drop the cached inbox after a reply/moderation so the next view is fresh. */
export function invalidateInbox(userId: string) {
  for (const [k, l] of loads) if (k.startsWith(`${userId}:`) && l.doneAt !== null) loads.delete(k);
}
