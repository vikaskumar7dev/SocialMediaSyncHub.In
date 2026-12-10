import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { MetaApiError } from "@/lib/meta/graph";
import { READ_CACHE_MS, apiFetch, cacheKey, clearMemo, memo, type CallKind } from "@/lib/http";

const gFetch = (url: string, init: RequestInit = {}, kind: CallKind = "read") => apiFetch("Google", url, init, kind, (m) => new MetaApiError(m));
import { appUrl } from "@/lib/meta/config";

// Google OAuth + YouTube Data / Analytics APIs. Errors are raised as MetaApiError so the shared
// error handling (auth errors → account "Expired", messages in the UI) works for YouTube too.

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export const googleRedirectUri = () => `${appUrl()}/api/google/callback`;

export function googleAuthorizeUrl(state: string) {
  const cfg = googleConfig();
  if (!cfg) throw new Error("Google isn't configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", googleRedirectUri());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  u.searchParams.set("access_type", "offline"); // get a refresh token
  u.searchParams.set("prompt", "consent select_account"); // always return a refresh token; let the user pick the channel
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

type GoogleError = {
  error?: { code?: number; message?: string; errors?: { reason?: string }[] } | string;
  error_description?: string;
};

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 204) return {} as T;
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    if (!res.ok) throw new MetaApiError(`Google API error (${res.status})`, undefined, undefined, res.status);
  }
  if (!res.ok) {
    const b = body as GoogleError;
    const msg = typeof b.error === "string" ? b.error_description || b.error : b.error?.message || `Google API error (${res.status})`;
    // 401 / invalid_grant = expired or revoked → treat like Meta's auth error code 190.
    const auth = res.status === 401 || b.error === "invalid_grant";
    throw new MetaApiError(msg.replace(/<[^>]+>/g, ""), auth ? 190 : res.status === 403 ? 200 : res.status === 404 ? 100 : undefined, undefined, res.status);
  }
  return body as T;
}

async function tokenRequest(params: Record<string, string>) {
  const cfg = googleConfig();
  if (!cfg) throw new Error("Google isn't configured.");
  return handle<{
    access_token: string;
    expires_in: number;
    refresh_token?: string;
    id_token?: string;
    scope?: string;
  }>(
    await gFetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          ...params,
        }),
      },
      "write",
    ),
  );
}

export async function exchangeGoogleCode(code: string) {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: googleRedirectUri(),
  });
}

/** A valid access token for a Google connection, refreshing (and saving) it when it's about to expire. */
export async function googleAccessToken(connectionId: string) {
  const c = await prisma.metaConnection.findUniqueOrThrow({
    where: { id: connectionId },
  });
  if (c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 120_000) return decrypt(c.userTokenEnc);
  if (!c.refreshTokenEnc) throw new MetaApiError("Google access expired. Reconnect YouTube.", 190);
  const t = await tokenRequest({
    grant_type: "refresh_token",
    refresh_token: decrypt(c.refreshTokenEnc),
  });
  const enc = encrypt(t.access_token);
  await prisma.metaConnection.update({
    where: { id: c.id },
    data: {
      userTokenEnc: enc,
      tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
    },
  });
  await prisma.socialAccount.updateMany({
    where: { connectionId: c.id },
    data: { accessTokenEnc: enc },
  });
  return t.access_token;
}

// ─── API client ──────────────────────────────────────────────────────────

type Params = Record<string, string | number | boolean | undefined | null>;
const qs = (p: Params) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  return sp;
};
const YT = "https://www.googleapis.com/youtube/v3";

/** Public reads can use a server API key instead of a user's login: pass "key:<API key>" as the token. */
const ytGet = async <T>(path: string, token: string, params: Params = {}) =>
  handle<T>(
    token.startsWith("key:")
      ? await gFetch(`${YT}/${path}?${qs({ ...params, key: token.slice(4) })}`)
      : await gFetch(`${YT}/${path}?${qs(params)}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
  );

/** Google said the saved login can't be refreshed any more: the user has to connect YouTube again. */
export const isRevokedGoogleLogin = (e: unknown) => /expired or revoked|invalid_grant|reconnect youtube/i.test(String((e as Error)?.message ?? e));

export const yt = {
  get: ytGet,
  getCached: <T>(path: string, token: string, params: Params = {}) =>
    memo(cacheKey("yt", path, token, JSON.stringify(params)), READ_CACHE_MS, () => ytGet<T>(path, token, params)),
  post: async <T>(path: string, token: string, params: Params, body?: unknown) => {
    clearMemo();
    return handle<T>(
      await gFetch(
        `${YT}/${path}?${qs(params)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        },
        "write",
      ),
    );
  },
  del: async <T>(path: string, token: string, params: Params) => {
    clearMemo();
    return handle<T>(await gFetch(`${YT}/${path}?${qs(params)}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }, "write"));
  },
  /** Analytics reports change slowly, so repeated reads within 30s share one answer. */
  analytics: <T>(token: string, params: Params) =>
    memo(cacheKey("yta", token, JSON.stringify(params)), READ_CACHE_MS, async () =>
      handle<T>(
        await gFetch(`https://youtubeanalytics.googleapis.com/v2/reports?${qs({ ids: "channel==MINE", ...params })}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ),
    ),
};

// ─── Connecting channels ─────────────────────────────────────────────────

type Channel = {
  id: string;
  snippet: {
    title: string;
    customUrl?: string;
    thumbnails?: { default?: { url: string }; medium?: { url: string } };
  };
  statistics?: {
    subscriberCount?: string;
    videoCount?: string;
    hiddenSubscriberCount?: boolean;
  };
};

/** Store the Google login and import the YouTube channel(s) it manages. */
export async function upsertGoogleConnection(userId: string, tokens: { access_token: string; expires_in: number; refresh_token?: string }) {
  const me = await handle<{ sub: string; email?: string; name?: string }>(
    await gFetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    }),
  );
  const existing = await prisma.metaConnection.findUnique({
    where: { userId_fbUserId: { userId, fbUserId: `google:${me.sub}` } },
  });
  if (!tokens.refresh_token && !existing?.refreshTokenEnc) {
    throw new Error("Google didn't return a refresh token. Remove the app's access in your Google Account (Security → Third-party access) and connect again.");
  }
  const conn = await prisma.metaConnection.upsert({
    where: { userId_fbUserId: { userId, fbUserId: `google:${me.sub}` } },
    create: {
      userId,
      kind: "GOOGLE",
      fbUserId: `google:${me.sub}`,
      fbUserName: me.email ?? me.name ?? "Google account",
      userTokenEnc: encrypt(tokens.access_token),
      tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      refreshTokenEnc: tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
      scopes: GOOGLE_SCOPES.join(","),
    },
    update: {
      fbUserName: me.email ?? me.name ?? "Google account",
      userTokenEnc: encrypt(tokens.access_token),
      tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      ...(tokens.refresh_token ? { refreshTokenEnc: encrypt(tokens.refresh_token) } : {}),
    },
  });
  const channels = await importYouTubeChannels(userId, conn.id, tokens.access_token);
  return { connection: conn, channels };
}

export async function importYouTubeChannels(userId: string, connectionId: string, token: string) {
  const res = await yt.get<{ items?: Channel[] }>("channels", token, {
    part: "snippet,statistics",
    mine: true,
    maxResults: 50,
  });
  const items = res.items ?? [];
  const now = new Date();
  for (const ch of items) {
    const data = {
      connectionId,
      name: ch.snippet.title,
      username: ch.snippet.customUrl ?? null,
      pictureUrl: ch.snippet.thumbnails?.medium?.url ?? ch.snippet.thumbnails?.default?.url ?? null,
      followers: ch.statistics?.hiddenSubscriberCount ? null : Number(ch.statistics?.subscriberCount ?? 0),
      mediaCount: Number(ch.statistics?.videoCount ?? 0),
      accessTokenEnc: encrypt(token),
      status: "ACTIVE" as const,
      lastError: null,
      lastSyncedAt: now,
    };
    await prisma.socialAccount.upsert({
      where: {
        userId_platform_externalId: {
          userId,
          platform: "YOUTUBE",
          externalId: ch.id,
        },
      },
      create: { userId, platform: "YOUTUBE", externalId: ch.id, ...data },
      update: data,
    });
  }
  return items.length;
}

// ─── Reading ─────────────────────────────────────────────────────────────

export type YtVideo = {
  id: string;
  snippet: {
    title: string;
    description?: string;
    publishedAt: string;
    thumbnails?: Record<string, { url: string }>;
  };
  statistics?: {
    viewCount?: string;
    likeCount?: string;
    commentCount?: string;
  };
  status?: { privacyStatus?: string };
  contentDetails?: { duration?: string };
};

export const uploadsPlaylist = (channelId: string) => `UU${channelId.slice(2)}`;
export const watchUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;
export const thumb = (v: YtVideo) => v.snippet.thumbnails?.medium?.url ?? v.snippet.thumbnails?.high?.url ?? v.snippet.thumbnails?.default?.url ?? null;

export async function recentVideos(channelId: string, token: string, limit: number) {
  const list = await yt.get<{
    items?: { contentDetails: { videoId: string } }[];
  }>("playlistItems", token, {
    part: "contentDetails",
    playlistId: uploadsPlaylist(channelId),
    maxResults: Math.min(limit, 50),
  });
  const ids = (list.items ?? []).map((i) => i.contentDetails.videoId);
  if (!ids.length) return [];
  const v = await yt.get<{ items?: YtVideo[] }>("videos", token, {
    part: "snippet,statistics,status,contentDetails",
    id: ids.join(","),
    maxResults: 50,
  });
  return v.items ?? [];
}

export async function videoById(id: string, token: string) {
  const v = await yt.get<{ items?: YtVideo[] }>("videos", token, {
    part: "snippet,statistics,status,contentDetails",
    id,
  });
  const item = v.items?.[0];
  if (!item) throw new MetaApiError("This video no longer exists on YouTube.", 100, 33, 404);
  return item;
}

type YtComment = {
  id: string;
  snippet: {
    textDisplay?: string;
    textOriginal?: string;
    authorDisplayName?: string;
    authorChannelId?: { value: string };
    publishedAt: string;
    likeCount?: number;
    moderationStatus?: string;
    videoId?: string;
  };
};
export type YtThread = {
  id: string;
  snippet: {
    videoId?: string;
    topLevelComment: YtComment;
    totalReplyCount?: number;
  };
  replies?: { comments: YtComment[] };
};

export async function commentThreads(
  token: string,
  params: {
    videoId?: string;
    allThreadsRelatedToChannelId?: string;
    maxResults?: number;
    moderationStatus?: string;
  },
) {
  const r = await yt.get<{ items?: YtThread[] }>("commentThreads", token, {
    part: "snippet,replies",
    order: "time",
    textFormat: "plainText",
    maxResults: 50,
    ...params,
  });
  return r.items ?? [];
}

export function mapYtComment(c: YtComment, channelId: string) {
  const mine = c.snippet.authorChannelId?.value === channelId;
  return {
    id: c.id,
    text: c.snippet.textDisplay ?? c.snippet.textOriginal ?? "",
    author: c.snippet.authorDisplayName ?? "YouTube user",
    createdAt: c.snippet.publishedAt,
    likes: c.snippet.likeCount ?? 0,
    hidden: c.snippet.moderationStatus === "rejected" || c.snippet.moderationStatus === "heldForReview",
    canHide: !mine,
    canDelete: mine, // YouTube only lets you delete your own comments
  };
}

// ─── Writing ─────────────────────────────────────────────────────────────

export async function ytReply(token: string, parentId: string, text: string) {
  return yt.post<{ id: string }>("comments", token, { part: "snippet" }, { snippet: { parentId, textOriginal: text } });
}

export async function ytTopLevelComment(token: string, videoId: string, text: string) {
  return yt.post<{ id: string }>(
    "commentThreads",
    token,
    { part: "snippet" },
    {
      snippet: {
        videoId,
        topLevelComment: { snippet: { textOriginal: text } },
      },
    },
  );
}

export async function ytSetHidden(token: string, commentId: string, hidden: boolean) {
  return yt.post("comments/setModerationStatus", token, {
    id: commentId,
    moderationStatus: hidden ? "rejected" : "published",
  });
}

export async function ytDeleteComment(token: string, commentId: string) {
  return yt.del("comments", token, { id: commentId });
}

export async function ytDeleteVideo(token: string, videoId: string) {
  return yt.del("videos", token, { id: videoId });
}

/** Resumable upload: start a session with the metadata, then send the file bytes. */
export async function ytUpload(
  token: string,
  file: { blob: Blob; mime: string },
  meta: {
    title: string;
    description: string;
    tags?: string[];
    categoryId?: string;
    privacyStatus: string;
    madeForKids: boolean;
  },
) {
  clearMemo();
  const start = await gFetch(
    `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(file.blob.size),
        "X-Upload-Content-Type": file.mime,
      },
      body: JSON.stringify({
        snippet: {
          title: meta.title,
          description: meta.description,
          tags: meta.tags,
          categoryId: meta.categoryId ?? "22",
        },
        status: {
          privacyStatus: meta.privacyStatus,
          selfDeclaredMadeForKids: meta.madeForKids,
        },
      }),
    },
    "write",
  );
  if (!start.ok) await handle(start);
  const uploadUrl = start.headers.get("location");
  if (!uploadUrl) throw new Error("YouTube didn't return an upload URL.");
  const put = await gFetch(uploadUrl, { method: "PUT", headers: { "Content-Type": file.mime }, body: file.blob }, "upload");
  return handle<{ id: string; status?: { uploadStatus?: string } }>(put);
}

// ─── Analytics ───────────────────────────────────────────────────────────

type Report = {
  columnHeaders?: { name: string }[];
  rows?: (string | number)[][];
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

const CHANNEL_METRICS: [string, string][] = [
  ["views", "Views"],
  ["estimatedMinutesWatched", "Watch time (minutes)"],
  ["averageViewDuration", "Avg. view duration (s)"],
  ["likes", "Likes"],
  ["comments", "Comments"],
  ["shares", "Shares"],
  ["subscribersGained", "Subscribers gained"],
  ["subscribersLost", "Subscribers lost"],
];

/** Daily channel metrics for the last `days` days (YouTube Analytics lags ~2 days). */
export async function channelAnalytics(token: string, days: number) {
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400_000);
  const r = await yt.analytics<Report>(token, {
    startDate: isoDay(start),
    endDate: isoDay(end),
    metrics: CHANNEL_METRICS.map(([k]) => k).join(","),
    dimensions: "day",
    sort: "day",
  });
  const cols = (r.columnHeaders ?? []).map((c) => c.name);
  return CHANNEL_METRICS.map(([key, title]) => {
    const i = cols.indexOf(key);
    const series = (r.rows ?? []).map((row) => ({
      date: String(row[0]),
      value: Number(row[i] ?? 0),
    }));
    const total =
      key === "averageViewDuration"
        ? Math.round(series.reduce((a, b) => a + b.value, 0) / Math.max(1, series.filter((s) => s.value).length))
        : series.reduce((a, b) => a + b.value, 0);
    return { key, title, total, series };
  });
}

/** Lifetime totals for one video. */
export async function videoAnalytics(token: string, videoId: string) {
  const r = await yt.analytics<Report>(token, {
    startDate: "2005-04-23",
    endDate: isoDay(new Date()),
    filters: `video==${videoId}`,
    metrics: "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,dislikes,comments,shares,subscribersGained",
  });
  const cols = (r.columnHeaders ?? []).map((c) => c.name);
  const row = r.rows?.[0] ?? [];
  const out: Record<string, number> = {};
  cols.forEach((c, i) => (out[c] = Number(row[i] ?? 0)));
  return out;
}

/** Viewer age/gender (percentages) and top countries (views), last 90 days. */
export async function viewerDemographics(token: string) {
  const end = isoDay(new Date());
  const start = isoDay(new Date(Date.now() - 90 * 86400_000));
  const [ag, geo] = await Promise.all([
    yt.analytics<Report>(token, {
      startDate: start,
      endDate: end,
      metrics: "viewerPercentage",
      dimensions: "ageGroup,gender",
    }),
    yt.analytics<Report>(token, {
      startDate: start,
      endDate: end,
      metrics: "views",
      dimensions: "country",
      sort: "-views",
      maxResults: 10,
    }),
  ]);
  const age = new Map<string, number>();
  const gender = new Map<string, number>();
  for (const [a, g, pct] of ag.rows ?? []) {
    const label = String(a).replace("age", "").replace("-", "–");
    age.set(label, (age.get(label) ?? 0) + Number(pct));
    const gl = g === "female" ? "Women" : g === "male" ? "Men" : "Other";
    gender.set(gl, (gender.get(gl) ?? 0) + Number(pct));
  }
  return {
    age: [...age.entries()].map(([label, value]) => ({ label, value: Math.round(value * 10) / 10 })).sort((a, b) => a.label.localeCompare(b.label)),
    gender: [...gender.entries()].map(([label, value]) => ({
      label,
      value: Math.round(value * 10) / 10,
    })),
    country: (geo.rows ?? []).map(([c, v]) => ({
      label: String(c),
      value: Number(v),
    })),
  };
}
