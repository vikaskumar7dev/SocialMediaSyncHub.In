import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { MetaApiError } from "./graph";
import { READ_CACHE_MS, apiFetch, cacheKey, clearMemo, memo, type CallKind } from "@/lib/http";

const thFetch = (url: string, init: RequestInit = {}, kind: CallKind = "read") => apiFetch("Threads", url, init, kind, (m) => new MetaApiError(m));
import { publicBaseUrl } from "@/lib/public-media";

// Threads has its own API host, login and app credentials (the "Threads" use case in the Meta app).

const BASE = "https://graph.threads.net";
const VERSION = "v1.0";

export const THREADS_SCOPES = ["threads_basic", "threads_content_publish", "threads_manage_insights", "threads_manage_replies", "threads_read_replies"];

export function threadsConfig() {
  const appId = process.env.THREADS_APP_ID;
  const appSecret = process.env.THREADS_APP_SECRET;
  return appId && appSecret ? { appId, appSecret } : null;
}

/** THREADS_REDIRECT_URL overrides the callback (e.g. a public tunnel URL when Threads won't accept localhost). */
export const threadsRedirectUri = () => process.env.THREADS_REDIRECT_URL?.trim() || `${publicBaseUrl()}/api/threads/callback`;

type Params = Record<string, string | number | boolean | undefined | null>;
const qs = (p: Params) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  return sp;
};

async function handle<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as {
    error?: {
      message: string;
      code?: number;
      error_subcode?: number;
      error_user_msg?: string;
    };
  };
  if (!res.ok || body.error) {
    const e = body.error;
    throw new MetaApiError(e?.error_user_msg || e?.message || `Threads API error (${res.status})`, e?.code, e?.error_subcode, res.status);
  }
  return body as T;
}

const thGet = async <T>(path: string, token: string, params: Params = {}) =>
  handle<T>(await thFetch(`${BASE}/${VERSION}/${path}?${qs({ ...params, access_token: token })}`));

export const threads = {
  get: thGet,
  getCached: <T>(path: string, token: string, params: Params = {}) =>
    memo(cacheKey("threads", path, token, JSON.stringify(params)), READ_CACHE_MS, () => thGet<T>(path, token, params)),
  post: async <T>(path: string, token: string, params: Params = {}) => {
    clearMemo();
    return handle<T>(
      await thFetch(
        `${BASE}/${VERSION}/${path}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: qs({ ...params, access_token: token }),
        },
        "write",
      ),
    );
  },
  del: async <T>(path: string, token: string) => {
    clearMemo();
    return handle<T>(await thFetch(`${BASE}/${VERSION}/${path}?${qs({ access_token: token })}`, { method: "DELETE" }, "write"));
  },
};

// ─── OAuth ───────────────────────────────────────────────────────────────

export function threadsAuthorizeUrl(state: string) {
  const cfg = threadsConfig();
  if (!cfg) throw new Error("Threads isn't configured. Set THREADS_APP_ID and THREADS_APP_SECRET.");
  const u = new URL("https://threads.net/oauth/authorize");
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("redirect_uri", threadsRedirectUri());
  u.searchParams.set("scope", THREADS_SCOPES.join(","));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("state", state);
  return u.toString();
}

export async function exchangeThreadsCode(code: string) {
  const cfg = threadsConfig();
  if (!cfg) throw new Error("Threads isn't configured.");
  const short = await handle<{
    access_token: string;
    user_id: string | number;
  }>(
    await thFetch(
      `${BASE}/oauth/access_token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: qs({
          client_id: cfg.appId,
          client_secret: cfg.appSecret,
          grant_type: "authorization_code",
          redirect_uri: threadsRedirectUri(),
          code,
        }),
      },
      "write",
    ),
  );
  const long = await handle<{ access_token: string; expires_in?: number }>(
    await thFetch(`${BASE}/access_token?${qs({ grant_type: "th_exchange_token", client_secret: cfg.appSecret, access_token: short.access_token })}`),
  );
  return {
    token: long.access_token,
    expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
  };
}

type ThreadsProfile = {
  id: string;
  username: string;
  name?: string;
  threads_profile_picture_url?: string;
  threads_biography?: string;
};

/** Store (or refresh) the Threads login and its single profile account for a platform user. */
export async function upsertThreadsConnection(userId: string, token: string, expiresAt: Date | null) {
  const me = await threads.get<ThreadsProfile>("me", token, {
    fields: "id,username,name,threads_profile_picture_url,threads_biography",
  });
  const followers = await threadsFollowers(me.id, token).catch(() => null);
  const conn = await prisma.metaConnection.upsert({
    where: { userId_fbUserId: { userId, fbUserId: `threads:${me.id}` } },
    create: {
      userId,
      kind: "THREADS",
      fbUserId: `threads:${me.id}`,
      fbUserName: `@${me.username}`,
      userTokenEnc: encrypt(token),
      tokenExpiresAt: expiresAt,
      scopes: THREADS_SCOPES.join(","),
    },
    update: {
      fbUserName: `@${me.username}`,
      userTokenEnc: encrypt(token),
      tokenExpiresAt: expiresAt,
    },
  });
  const data = {
    connectionId: conn.id,
    name: me.name || me.username,
    username: me.username,
    pictureUrl: me.threads_profile_picture_url ?? null,
    followers,
    accessTokenEnc: encrypt(token),
    status: "ACTIVE" as const,
    lastError: null,
    lastSyncedAt: new Date(),
  };
  await prisma.socialAccount.upsert({
    where: {
      userId_platform_externalId: {
        userId,
        platform: "THREADS",
        externalId: me.id,
      },
    },
    create: { userId, platform: "THREADS", externalId: me.id, ...data },
    update: data,
  });
  return { connection: conn, username: me.username };
}

/** Threads long-lived tokens last 60 days; refresh any that expire within 10 days. */
export async function refreshThreadsTokens() {
  const soon = new Date(Date.now() + 10 * 86400_000);
  const conns = await prisma.metaConnection.findMany({
    where: { kind: "THREADS", tokenExpiresAt: { lt: soon } },
  });
  let refreshed = 0;
  for (const c of conns) {
    try {
      const r = await handle<{ access_token: string; expires_in?: number }>(
        await thFetch(`${BASE}/refresh_access_token?${qs({ grant_type: "th_refresh_token", access_token: decrypt(c.userTokenEnc) })}`),
      );
      const enc = encrypt(r.access_token);
      const exp = r.expires_in ? new Date(Date.now() + r.expires_in * 1000) : null;
      await prisma.metaConnection.update({
        where: { id: c.id },
        data: { userTokenEnc: enc, tokenExpiresAt: exp },
      });
      await prisma.socialAccount.updateMany({
        where: { connectionId: c.id },
        data: { accessTokenEnc: enc },
      });
      refreshed++;
    } catch (e) {
      await prisma.socialAccount.updateMany({
        where: { connectionId: c.id },
        data: {
          status: "EXPIRED",
          lastError: `Threads login expired: ${(e as Error).message}`,
        },
      });
    }
  }
  return refreshed;
}

// ─── Reading ─────────────────────────────────────────────────────────────

export async function threadsFollowers(userId: string, token: string) {
  const r = await threads.get<{
    data: { name: string; total_value?: { value: number } }[];
  }>(`${userId}/threads_insights`, token, { metric: "followers_count" });
  return r.data[0]?.total_value?.value ?? null;
}

export type ThreadsPost = {
  id: string;
  text?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  permalink?: string;
  timestamp: string;
  children?: {
    data: { media_url?: string; media_type?: string; thumbnail_url?: string }[];
  };
};

export const THREADS_POST_FIELDS = "id,text,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type,thumbnail_url}";

export async function threadsPostMetrics(mediaId: string, token: string) {
  const r = await threads.get<{
    data: {
      name: string;
      values?: { value: number }[];
      total_value?: { value: number };
    }[];
  }>(`${mediaId}/insights`, token, {
    metric: "views,likes,replies,reposts,quotes,shares",
  });
  const out: Record<string, number> = {};
  for (const m of r.data) out[m.name] = m.total_value?.value ?? m.values?.[0]?.value ?? 0;
  return out;
}

export function threadsImage(p: ThreadsPost) {
  const kids = p.children?.data?.map((c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url)).filter((x): x is string => !!x) ?? [];
  if (kids.length) return kids;
  const one = p.media_type === "VIDEO" ? p.thumbnail_url : p.media_url;
  return one ? [one] : [];
}

// ─── Publishing ──────────────────────────────────────────────────────────

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitReady(id: string, token: string, attempts = 30) {
  for (let i = 0; i < attempts; i++) {
    const s = await threads.get<{ status?: string; error_message?: string }>(id, token, { fields: "status,error_message" });
    if (s.status === "FINISHED" || s.status === "PUBLISHED") return;
    if (s.status === "ERROR" || s.status === "EXPIRED") throw new Error(`Threads couldn't process the media: ${s.error_message ?? s.status}`);
    await wait(2000);
  }
  throw new Error("Threads is still processing the media. Try again in a few minutes.");
}

/** Publishes text, a link, one image or a carousel (image URLs must be public). */
export async function publishThread(
  userId: string,
  token: string,
  content: {
    text: string;
    link?: string | null;
    imageUrls: string[];
    videoUrl?: string;
    replyToId?: string;
  },
) {
  let creationId: string;
  if (content.videoUrl) {
    const c = await threads.post<{ id: string }>(`${userId}/threads`, token, {
      media_type: "VIDEO",
      video_url: content.videoUrl,
      text: content.text,
    });
    creationId = c.id;
    await waitReady(creationId, token, 90); // videos take longer to process
  } else if (content.imageUrls.length > 1) {
    const children: string[] = [];
    for (const url of content.imageUrls) {
      const c = await threads.post<{ id: string }>(`${userId}/threads`, token, {
        media_type: "IMAGE",
        image_url: url,
        is_carousel_item: true,
      });
      children.push(c.id);
    }
    for (const id of children) await waitReady(id, token);
    const parent = await threads.post<{ id: string }>(`${userId}/threads`, token, {
      media_type: "CAROUSEL",
      children: children.join(","),
      text: content.text,
    });
    creationId = parent.id;
  } else if (content.imageUrls.length === 1) {
    const c = await threads.post<{ id: string }>(`${userId}/threads`, token, {
      media_type: "IMAGE",
      image_url: content.imageUrls[0],
      text: content.text,
    });
    creationId = c.id;
  } else {
    const c = await threads.post<{ id: string }>(`${userId}/threads`, token, {
      media_type: "TEXT",
      text: content.text,
      link_attachment: content.link ?? undefined,
      reply_to_id: content.replyToId,
    });
    creationId = c.id;
  }
  await waitReady(creationId, token);
  const pub = await threads.post<{ id: string }>(`${userId}/threads_publish`, token, { creation_id: creationId });
  const info = await threads.get<{ permalink?: string }>(pub.id, token, { fields: "permalink" }).catch(() => ({ permalink: undefined }));
  return { externalId: pub.id, permalink: info.permalink ?? null };
}

// ─── Read helpers used by the shared content / insights / report modules ──

export async function threadsFeed(userId: string, token: string, limit: number) {
  const res = await threads.get<{ data: ThreadsPost[] }>(`${userId}/threads`, token, { fields: THREADS_POST_FIELDS, limit });
  // Metrics per post (Threads has no inline like/reply counts on the list endpoint).
  return Promise.all(
    res.data.map(async (p) => {
      const m = await threadsPostMetrics(p.id, token).catch(() => ({}) as Record<string, number>);
      return { post: p, metrics: m };
    }),
  );
}

export type ThreadsReply = {
  id: string;
  text?: string;
  username?: string;
  timestamp: string;
  hide_status?: string;
  replies?: { data: ThreadsReply[] };
};

export async function threadsReplies(mediaId: string, token: string) {
  const res = await threads.get<{ data: ThreadsReply[] }>(`${mediaId}/replies`, token, {
    fields: "id,text,username,timestamp,hide_status",
    reverse: false,
  });
  return res.data;
}

export async function threadsHideReply(replyId: string, token: string, hide: boolean) {
  return threads.post(`${replyId}/manage_reply`, token, { hide });
}

type InsightRow = {
  name: string;
  values?: { value: number; end_time?: string }[];
  total_value?: {
    value: number;
    breakdowns?: {
      results?: { dimension_values: string[]; value: number }[];
    }[];
  };
};

export async function threadsAccountInsights(userId: string, token: string, days: number) {
  const until = Math.floor(Date.now() / 1000);
  const since = until - Math.min(days, 90) * 86400;
  const out: {
    key: string;
    title: string;
    total: number;
    series: { date: string; value: number }[];
  }[] = [];
  const unavailable: string[] = [];
  const titles: Record<string, string> = {
    views: "Profile & post views",
    likes: "Likes",
    replies: "Replies",
    reposts: "Reposts",
    quotes: "Quotes",
    clicks: "Link clicks",
  };
  await Promise.all(
    Object.keys(titles).map(async (metric) => {
      try {
        const r = await threads.get<{ data: InsightRow[] }>(`${userId}/threads_insights`, token, { metric, since, until });
        const row = r.data[0];
        const series = (row?.values ?? []).map((v) => ({
          date: (v.end_time ?? "").slice(0, 10),
          value: v.value,
        }));
        out.push({
          key: metric,
          title: titles[metric],
          total: row?.total_value?.value ?? series.reduce((a, b) => a + b.value, 0),
          series,
        });
      } catch {
        unavailable.push(metric);
      }
    }),
  );
  return { metrics: out, unavailable };
}

export async function threadsDemographic(userId: string, token: string, breakdown: "age" | "gender" | "country" | "city") {
  const r = await threads.get<{ data: InsightRow[] }>(`${userId}/threads_insights`, token, { metric: "follower_demographics", breakdown });
  return (r.data[0]?.total_value?.breakdowns?.[0]?.results ?? []).map((x) => ({
    label: x.dimension_values[0],
    value: x.value,
  }));
}
