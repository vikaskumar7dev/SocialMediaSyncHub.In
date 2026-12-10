import "server-only";
import { prisma } from "@/lib/db";
import { apiFetch, memo, cacheKey, READ_CACHE_MS } from "@/lib/http";
import { getOwnedAccount } from "@/lib/meta/accounts";
import { graph, errorMessage, type Paged } from "@/lib/meta/graph";
import { thumb, uploadsPlaylist, watchUrl, yt, type YtVideo } from "@/lib/google/youtube";

/**
 * Videos the user can clip, read from official APIs:
 *  - connected Facebook Pages (videos + live videos: direct file links), Instagram (Reels/videos: direct file links),
 *    YouTube channels (uploads + live),
 *  - followed channels: any public YouTube channel (by @handle, via the user's Google connection) and Twitch channels
 *    (live now, most-viewed VODs, top clips; needs TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET).
 */

export type SourceKind = "live" | "past-live" | "upload" | "reel" | "clip";
export type SourceItem = {
  id: string;
  platform: "facebook" | "instagram" | "youtube" | "twitch";
  channel: string;
  title: string;
  thumbnail: string | null;
  /** What the clipper downloads: a direct file URL when the API gives one, else the page (yt-dlp). */
  url: string;
  direct: boolean;
  kind: SourceKind;
  views: number | null;
  likes: number | null;
  durationSec: number | null;
  publishedAt: string;
  /** Owned = from the user's own connected account (no rights confirmation needed). */
  owned: boolean;
};

export type SourcesResult = { items: SourceItem[]; errors: string[]; twitchConfigured: boolean; hasGoogle: boolean };

const isoDuration = (d?: string) => {
  const m = d?.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return m ? +(m[1] ?? 0) * 86400 + +(m[2] ?? 0) * 3600 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0) : null;
};

// ─── Connected accounts ──────────────────────────────────────────────────

type FbVideo = {
  id: string;
  title?: string;
  description?: string;
  length?: number;
  created_time: string;
  source?: string;
  picture?: string;
  permalink_url?: string;
};
type FbLive = {
  id: string;
  status: string;
  title?: string;
  creation_time: string;
  permalink_url?: string;
  video?: { id: string; source?: string; length?: number; picture?: string };
};
type IgMedia = {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  timestamp: string;
  like_count?: number;
  comments_count?: number;
};

async function facebookSources(acc: Awaited<ReturnType<typeof getOwnedAccount>> & object): Promise<SourceItem[]> {
  const [videos, lives] = await Promise.all([
    graph.getCached<Paged<FbVideo>>(`${acc.externalId}/videos`, acc.token, {
      fields: "id,title,description,length,created_time,source,picture,permalink_url",
      limit: 25,
    }),
    graph
      .getCached<Paged<FbLive>>(`${acc.externalId}/live_videos`, acc.token, {
        fields: "id,status,title,creation_time,permalink_url,video{id,source,length,picture}",
        limit: 10,
      })
      .catch(() => ({ data: [] as FbLive[] })),
  ]);
  const liveVideoIds = new Set(lives.data.map((l) => l.video?.id).filter(Boolean));
  const out: SourceItem[] = lives.data.map((l) => ({
    id: `fb-live-${l.id}`,
    platform: "facebook",
    channel: acc.name,
    title: l.title || "Live video",
    thumbnail: l.video?.picture ?? null,
    url: l.status === "LIVE" ? `https://www.facebook.com${l.permalink_url ?? ""}` : (l.video?.source ?? `https://www.facebook.com${l.permalink_url ?? ""}`),
    direct: l.status !== "LIVE" && !!l.video?.source,
    kind: l.status === "LIVE" ? "live" : "past-live",
    views: null,
    likes: null,
    durationSec: l.video?.length ?? null,
    publishedAt: l.creation_time,
    owned: true,
  }));
  for (const v of videos.data) {
    if (liveVideoIds.has(v.id) || !v.source) continue;
    out.push({
      id: `fb-${v.id}`,
      platform: "facebook",
      channel: acc.name,
      title: v.title || v.description?.slice(0, 80) || "Facebook video",
      thumbnail: v.picture ?? null,
      url: v.source,
      direct: true,
      kind: "upload",
      views: null,
      likes: null,
      durationSec: v.length ?? null,
      publishedAt: v.created_time,
      owned: true,
    });
  }
  return out;
}

async function instagramSources(acc: Awaited<ReturnType<typeof getOwnedAccount>> & object): Promise<SourceItem[]> {
  const res = await graph.getCached<Paged<IgMedia>>(`${acc.externalId}/media`, acc.token, {
    fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,timestamp,like_count,comments_count",
    limit: 40,
  });
  return res.data
    .filter((m) => m.media_type === "VIDEO" && m.media_url)
    .map((m) => ({
      id: `ig-${m.id}`,
      platform: "instagram" as const,
      channel: acc.username ? `@${acc.username}` : acc.name,
      title: m.caption?.split("\n")[0].slice(0, 90) || (m.media_product_type === "REELS" ? "Reel" : "Instagram video"),
      thumbnail: m.thumbnail_url ?? null,
      url: m.media_url!,
      direct: true,
      kind: m.media_product_type === "REELS" ? ("reel" as const) : ("upload" as const),
      views: null,
      likes: m.like_count ?? null,
      durationSec: null,
      publishedAt: m.timestamp,
      owned: true,
    }));
}

async function youtubeChannelVideos(channelId: string, channelName: string, token: string, owned: boolean): Promise<SourceItem[]> {
  const list = await yt.getCached<{ items?: { contentDetails: { videoId: string } }[] }>("playlistItems", token, {
    part: "contentDetails",
    playlistId: uploadsPlaylist(channelId),
    maxResults: 30,
  });
  const ids = (list.items ?? []).map((i) => i.contentDetails.videoId);
  if (!ids.length) return [];
  const v = await yt.getCached<{ items?: (YtVideo & { snippet: { liveBroadcastContent?: string }; liveStreamingDetails?: object })[] }>("videos", token, {
    part: "snippet,statistics,contentDetails,liveStreamingDetails",
    id: ids.join(","),
  });
  return (v.items ?? []).map((x) => ({
    id: `yt-${x.id}`,
    platform: "youtube" as const,
    channel: channelName,
    title: x.snippet.title,
    thumbnail: thumb(x),
    url: watchUrl(x.id),
    direct: false,
    kind: x.snippet.liveBroadcastContent === "live" ? "live" : x.liveStreamingDetails ? "past-live" : "upload",
    views: x.statistics?.viewCount ? Number(x.statistics.viewCount) : null,
    likes: x.statistics?.likeCount ? Number(x.statistics.likeCount) : null,
    durationSec: isoDuration(x.contentDetails?.duration),
    publishedAt: x.snippet.publishedAt,
    owned,
  }));
}

// ─── Twitch (app access token; public data) ──────────────────────────────

export const twitchConfigured = () => !!(process.env.TWITCH_CLIENT_ID && process.env.TWITCH_CLIENT_SECRET);
let twitchToken: { token: string; exp: number } | null = null;

async function twitch<T>(path: string): Promise<T> {
  if (!twitchConfigured()) throw new Error("Twitch isn't set up (TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET).");
  if (!twitchToken || twitchToken.exp < Date.now() + 60_000) {
    const r = await apiFetch(
      "Twitch",
      "https://id.twitch.tv/oauth2/token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: process.env.TWITCH_CLIENT_ID!,
          client_secret: process.env.TWITCH_CLIENT_SECRET!,
          grant_type: "client_credentials",
        }),
      },
      "write",
    );
    const j = (await r.json()) as { access_token?: string; expires_in?: number; message?: string };
    if (!r.ok || !j.access_token) throw new Error(`Twitch login failed: ${j.message ?? r.status}`);
    twitchToken = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  }
  return memo(cacheKey("twitch", path), READ_CACHE_MS, async () => {
    const r = await apiFetch("Twitch", `https://api.twitch.tv/helix/${path}`, {
      headers: { "Client-Id": process.env.TWITCH_CLIENT_ID!, Authorization: `Bearer ${twitchToken!.token}` },
    });
    const j = (await r.json()) as T & { message?: string };
    if (!r.ok) throw new Error(`Twitch: ${j.message ?? r.status}`);
    return j;
  });
}

const twitchDuration = (d: string) => {
  const m = d.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
  return m ? +(m[1] ?? 0) * 3600 + +(m[2] ?? 0) * 60 + +(m[3] ?? 0) : null;
};

export async function twitchUser(login: string) {
  const r = await twitch<{ data: { id: string; login: string; display_name: string; profile_image_url: string }[] }>(
    `users?login=${encodeURIComponent(login)}`,
  );
  return r.data[0] ?? null;
}

async function twitchSources(login: string, name: string): Promise<SourceItem[]> {
  const user = await twitchUser(login);
  if (!user) return [];
  type Stream = { id: string; title: string; viewer_count: number; started_at: string; thumbnail_url: string };
  type Video = { id: string; title: string; url: string; view_count: number; created_at: string; duration: string; thumbnail_url: string; type: string };
  type ClipT = { id: string; title: string; url: string; view_count: number; created_at: string; duration: number; thumbnail_url: string };
  const [streams, videos, clips] = await Promise.all([
    twitch<{ data: Stream[] }>(`streams?user_id=${user.id}`),
    twitch<{ data: Video[] }>(`videos?user_id=${user.id}&first=20&sort=views`),
    twitch<{ data: ClipT[] }>(`clips?broadcaster_id=${user.id}&first=20`),
  ]);
  const size = (u: string) => u.replace("%{width}", "480").replace("%{height}", "270").replace("{width}", "480").replace("{height}", "270");
  return [
    ...streams.data.map((s) => ({
      id: `tw-live-${s.id}`,
      platform: "twitch" as const,
      channel: name,
      title: s.title || "Live",
      thumbnail: size(s.thumbnail_url),
      url: `https://www.twitch.tv/${user.login}`,
      direct: false,
      kind: "live" as const,
      views: s.viewer_count,
      likes: null,
      durationSec: null,
      publishedAt: s.started_at,
      owned: false,
    })),
    ...videos.data.map((v) => ({
      id: `tw-v-${v.id}`,
      platform: "twitch" as const,
      channel: name,
      title: v.title,
      thumbnail: v.thumbnail_url ? size(v.thumbnail_url) : null,
      url: v.url,
      direct: false,
      kind: (v.type === "archive" ? "past-live" : "upload") as SourceKind,
      views: v.view_count,
      likes: null,
      durationSec: twitchDuration(v.duration),
      publishedAt: v.created_at,
      owned: false,
    })),
    ...clips.data.map((c) => ({
      id: `tw-c-${c.id}`,
      platform: "twitch" as const,
      channel: name,
      title: c.title,
      thumbnail: c.thumbnail_url,
      url: c.url,
      direct: false,
      kind: "clip" as const,
      views: c.view_count,
      likes: null,
      durationSec: Math.round(c.duration),
      publishedAt: c.created_at,
      owned: false,
    })),
  ];
}

// ─── Public YouTube channels (by @handle) ────────────────────────────────

/**
 * Something that can read public YouTube data: a fresh login from any of the user's connected YouTube channels
 * (one whose refresh still works), else the server's YOUTUBE_API_KEY (as "key:…"), else null.
 */
export async function anyGoogleToken(userId: string) {
  const accs = await prisma.socialAccount.findMany({ where: { userId, platform: "YOUTUBE", status: "ACTIVE" }, select: { id: true } });
  for (const a of accs) {
    try {
      const acc = await getOwnedAccount(userId, a.id);
      // getOwnedAccount flags a login Google won't refresh any more; skip it and try the next channel.
      const now = await prisma.socialAccount.findUnique({ where: { id: a.id }, select: { status: true } });
      if (acc && now?.status === "ACTIVE") return acc.token;
    } catch {
      // try the next channel
    }
  }
  const key = process.env.YOUTUBE_API_KEY?.trim();
  return key ? `key:${key}` : null;
}

export type YtChannelHit = { id: string; title: string; handle: string | null; picture: string | null; exact: boolean };
type YtChannel = { id: string; snippet: { title: string; customUrl?: string; thumbnails?: { default?: { url: string } } } };
const hit = (c: YtChannel, exact: boolean): YtChannelHit => ({
  id: c.id,
  title: c.snippet.title,
  handle: c.snippet.customUrl ?? null,
  picture: c.snippet.thumbnails?.default?.url ?? null,
  exact,
});

/**
 * Finds YouTube channels from a channel URL, ID, @handle or a plain name. An ID, /user/ URL or @handle that exists
 * gives one exact match; anything else also searches YouTube by name (up to 6 channels, best first) to pick from.
 */
export async function findYoutubeChannels(token: string, input: string): Promise<YtChannelHit[]> {
  const v = input.trim();
  const byId = async (ids: string) => (await yt.get<{ items?: YtChannel[] }>("channels", token, { part: "snippet", id: ids })).items ?? [];
  const id = v.match(/(UC[\w-]{22})/)?.[1];
  if (id) return (await byId(id)).map((c) => hit(c, true));
  const user = v.match(/youtube\.com\/user\/([\w.-]+)/i)?.[1];
  if (user) {
    const r = await yt.get<{ items?: YtChannel[] }>("channels", token, { part: "snippet", forUsername: user });
    if (r.items?.length) return r.items.map((c) => hit(c, true));
  }
  const explicit = v.match(/@([\w.-]{3,100})/)?.[1];
  const bare = v.replace(/^https?:\/\/(www\.|m\.)?youtube\.com\/(c\/)?/i, "").split(/[/?#]/)[0];
  const handle = explicit ?? bare.replace(/\s+/g, "");
  const exact = /^[\w.-]{3,100}$/.test(handle)
    ? ((await yt.get<{ items?: YtChannel[] }>("channels", token, { part: "snippet", forHandle: `@${handle}` })).items ?? [])
    : [];
  if (explicit && exact.length) return exact.map((c) => hit(c, true));
  // A plain name (or a handle that doesn't exist): search channels by name.
  const q = bare.replace(/^@/, "").replace(/[-_]+/g, " ").trim().slice(0, 100);
  if (!q) return exact.map((c) => hit(c, true));
  const found = await yt.getCached<{ items?: { id: { channelId: string } }[] }>("search", token, { part: "snippet", type: "channel", q, maxResults: 6 });
  const ids = (found.items ?? []).map((i) => i.id.channelId).filter((x) => x && !exact.some((c) => c.id === x));
  const more = ids.length ? await byId(ids.join(",")) : [];
  more.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  return [...exact.map((c) => hit(c, true)), ...more.map((c) => hit(c, false))];
}

/** Turns Google's "invalid credentials" errors into a clear reconnect message. */
export const youtubeAuthHint = (name: string, e: unknown) =>
  /invalid authentication credentials|expired or revoked|invalid_grant|reconnect youtube/i.test(errorMessage(e))
    ? `${name}: the YouTube login expired or was revoked. Reconnect YouTube on the Connections page.`
    : `${name}: ${errorMessage(e)}`;

// ─── All sources ─────────────────────────────────────────────────────────

export async function listSources(userId: string): Promise<SourcesResult> {
  const errors: string[] = [];
  const accounts = await prisma.socialAccount.findMany({ where: { userId, status: "ACTIVE", platform: { in: ["FACEBOOK", "INSTAGRAM", "YOUTUBE"] } } });
  const followed = await prisma.streamChannel.findMany({ where: { userId } });
  const googleToken = await anyGoogleToken(userId);

  const jobs: Promise<SourceItem[]>[] = accounts.map(async (a) => {
    const acc = await getOwnedAccount(userId, a.id);
    if (!acc) return [];
    try {
      if (a.platform === "FACEBOOK") return await facebookSources(acc);
      if (a.platform === "INSTAGRAM") return await instagramSources(acc);
      return await youtubeChannelVideos(acc.externalId, acc.name, acc.token, true);
    } catch (e) {
      errors.push(a.platform === "YOUTUBE" ? youtubeAuthHint(a.name, e) : `${a.name}: ${errorMessage(e)}`);
      return [];
    }
  });
  for (const c of followed) {
    jobs.push(
      (async () => {
        try {
          if (c.platform === "twitch") return await twitchSources(c.externalId, c.name);
          if (c.platform === "youtube" && googleToken) return await youtubeChannelVideos(c.externalId, c.name, googleToken, false);
          if (c.platform === "youtube") errors.push(`${c.name}: reconnect YouTube on the Connections page (or set YOUTUBE_API_KEY) to browse other YouTube channels.`);
          return [];
        } catch (e) {
          errors.push(c.platform === "youtube" ? youtubeAuthHint(c.name, e) : `${c.name}: ${errorMessage(e)}`);
          return [];
        }
      })(),
    );
  }
  const items = (await Promise.all(jobs)).flat();
  for (const a of await prisma.socialAccount.findMany({ where: { userId, platform: "YOUTUBE", status: "EXPIRED" }, select: { name: true } })) {
    errors.push(`${a.name}: the YouTube login expired or was revoked. Reconnect YouTube on the Connections page.`);
  }
  return { items, errors: [...new Set(errors)], twitchConfigured: twitchConfigured(), hasGoogle: !!googleToken };
}
