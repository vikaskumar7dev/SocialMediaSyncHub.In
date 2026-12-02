import "server-only";
import { liPostReport } from "@/lib/linkedin/reports";
import { graph } from "./graph";
import type { OwnedAccount } from "./accounts";
import { thumb, videoAnalytics, videoById, watchUrl } from "@/lib/google/youtube";
import { THREADS_POST_FIELDS, threads, threadsImage, threadsPostMetrics, type ThreadsPost } from "./threads";

export type PostMetric = {
  key: string;
  title: string;
  value: number;
  hint?: string;
};

export type PostReport = {
  id: string;
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  text: string;
  createdAt: string;
  permalink: string | null;
  mediaType: string | null;
  /** Image/thumbnail URLs (several for carousels / multi-photo posts). */
  images: string[];
  videoUrl: string | null;
  likes: number;
  comments: number;
  shares: number;
  saves: number | null;
  reactions: { type: string; count: number }[];
  metrics: PostMetric[];
  unavailable: string[];
  reach: number | null;
  views: number | null;
  /** Interactions ÷ reach, when reach is known. */
  engagementRate: number | null;
  commentsEnabled: boolean | null;
  canEditText: boolean;
};

const FB_REACTIONS = ["LIKE", "LOVE", "CARE", "HAHA", "WOW", "SAD", "ANGRY"] as const;

// Each metric is requested separately: Meta renames and retires post metrics often, and one bad
// metric would otherwise fail the whole request.
const FB_POST_METRICS: [string, string, string?][] = [
  ["post_media_view", "Views", "Times the post was on screen"],
  ["post_total_media_view_unique", "Viewers", "People who saw the post"],
  ["post_clicks", "Clicks", "Clicks anywhere on the post"],
  ["post_video_views", "Video views (3s+)"],
  ["post_video_avg_time_watched", "Avg. watch time"],
];

const IG_POST_METRICS: [string, string, string?][] = [
  ["views", "Views"],
  ["reach", "Reach", "Accounts that saw the post"],
  ["saved", "Saves"],
  ["shares", "Shares"],
  ["total_interactions", "Interactions"],
  ["profile_visits", "Profile visits"],
  ["follows", "Follows"],
  ["ig_reels_avg_watch_time", "Avg. watch time"],
  ["ig_reels_video_view_total_time", "Total watch time"],
];

type InsightResp = {
  data: {
    name: string;
    values?: { value: number | Record<string, number> }[];
    total_value?: { value: number };
  }[];
};

function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (v && typeof v === "object") return Object.values(v as Record<string, number>).reduce((a, b) => a + (b || 0), 0);
  return 0;
}

async function metricsFor(objectId: string, token: string, list: [string, string, string?][]) {
  const results = await Promise.allSettled(
    list.map(async ([key, title, hint]) => {
      const r = await graph.getCached<InsightResp>(`${objectId}/insights`, token, { metric: key, period: "lifetime" });
      const row = r.data[0];
      const value = row?.total_value?.value ?? num(row?.values?.[0]?.value);
      return { key, title, value, hint } satisfies PostMetric;
    }),
  );
  const metrics: PostMetric[] = [];
  const unavailable: string[] = [];
  results.forEach((r, i) => (r.status === "fulfilled" ? metrics.push(r.value) : unavailable.push(list[i][0])));
  return { metrics, unavailable };
}

type FbPost = {
  id: string;
  message?: string;
  story?: string;
  created_time: string;
  permalink_url?: string;
  full_picture?: string;
  status_type?: string;
  shares?: { count: number };
  comments?: { summary?: { total_count: number } };
  attachments?: {
    data: {
      media_type?: string;
      media?: { image?: { src: string }; source?: string };
      subattachments?: { data: { media?: { image?: { src: string } } }[] };
    }[];
  };
  from?: { id: string };
} & Record<string, { summary?: { total_count: number } } | unknown>;

export async function getPostReport(acc: OwnedAccount, postId: string): Promise<PostReport> {
  if (acc.platform === "LINKEDIN") return liPostReport(acc, postId);
  if (acc.platform === "YOUTUBE") {
    const [v, a] = await Promise.all([videoById(postId, acc.token), videoAnalytics(acc.token, postId).catch(() => null)]);
    const views = Number(v.statistics?.viewCount ?? 0);
    const likes = Number(v.statistics?.likeCount ?? 0);
    const comments = Number(v.statistics?.commentCount ?? 0);
    const titles: Record<string, string> = {
      views: "Views",
      estimatedMinutesWatched: "Watch time (minutes)",
      averageViewDuration: "Avg. view duration (s)",
      averageViewPercentage: "Avg. % viewed",
      likes: "Likes",
      dislikes: "Dislikes",
      comments: "Comments",
      shares: "Shares",
      subscribersGained: "Subscribers gained",
    };
    const metrics = a
      ? Object.entries(a).map(([key, value]) => ({
          key,
          title: titles[key] ?? key,
          value,
        }))
      : [];
    const interactions = likes + comments + (a?.shares ?? 0);
    return {
      id: v.id,
      platform: "YOUTUBE",
      text: v.snippet.title + (v.snippet.description ? `\n\n${v.snippet.description}` : ""),
      createdAt: v.snippet.publishedAt,
      permalink: watchUrl(v.id),
      mediaType: v.status?.privacyStatus ? `video · ${v.status.privacyStatus}` : "video",
      images: [thumb(v)].filter((x): x is string => !!x),
      videoUrl: null,
      likes,
      comments,
      shares: a?.shares ?? 0,
      saves: null,
      reactions: [],
      metrics,
      unavailable: a ? [] : ["YouTube Analytics (needs the yt-analytics permission; data appears after ~2 days)"],
      reach: null,
      views,
      engagementRate: views ? interactions / views : null,
      commentsEnabled: null,
      canEditText: false,
    };
  }
  if (acc.platform === "THREADS") {
    const [p, m] = await Promise.all([
      threads.getCached<ThreadsPost>(postId, acc.token, {
        fields: THREADS_POST_FIELDS,
      }),
      threadsPostMetrics(postId, acc.token).catch(() => ({}) as Record<string, number>),
    ]);
    const titles: Record<string, string> = {
      views: "Views",
      likes: "Likes",
      replies: "Replies",
      reposts: "Reposts",
      quotes: "Quotes",
      shares: "Shares",
    };
    const metrics = Object.entries(m).map(([key, value]) => ({
      key,
      title: titles[key] ?? key,
      value,
    }));
    const interactions = (m.likes ?? 0) + (m.replies ?? 0) + (m.reposts ?? 0) + (m.quotes ?? 0) + (m.shares ?? 0);
    return {
      id: p.id,
      platform: "THREADS",
      text: p.text ?? "",
      createdAt: p.timestamp,
      permalink: p.permalink ?? null,
      mediaType: p.media_type ?? null,
      images: threadsImage(p),
      videoUrl: p.media_type === "VIDEO" ? (p.media_url ?? null) : null,
      likes: m.likes ?? 0,
      comments: m.replies ?? 0,
      shares: (m.reposts ?? 0) + (m.quotes ?? 0) + (m.shares ?? 0),
      saves: null,
      reactions: [],
      metrics,
      unavailable: [],
      reach: null,
      views: m.views ?? null,
      // Threads doesn't report reach, so the rate is based on views.
      engagementRate: m.views ? interactions / m.views : null,
      commentsEnabled: null,
      canEditText: false,
    };
  }
  if (acc.platform === "FACEBOOK") {
    const reactionFields = FB_REACTIONS.map((t) => `reactions.type(${t}).limit(0).summary(total_count).as(r_${t.toLowerCase()})`).join(",");
    const p = await graph.getCached<FbPost>(postId, acc.token, {
      fields:
        "id,message,story,created_time,permalink_url,full_picture,status_type,shares,from," +
        "comments.summary(true).limit(0)," +
        "attachments{media_type,media{image{src},source},subattachments.limit(10){media{image{src}}}}," +
        reactionFields,
    });
    const reactions = FB_REACTIONS.map((t) => ({
      type: t,
      count: ((p[`r_${t.toLowerCase()}`] as { summary?: { total_count: number } } | undefined)?.summary?.total_count ?? 0) as number,
    })).filter((r) => r.count > 0);
    const likes = reactions.reduce((a, r) => a + r.count, 0);
    const att = p.attachments?.data?.[0];
    const subImages = att?.subattachments?.data?.map((s) => s.media?.image?.src).filter((x): x is string => !!x) ?? [];
    const images = subImages.length ? subImages : [att?.media?.image?.src ?? p.full_picture].filter((x): x is string => !!x);

    const { metrics, unavailable } = await metricsFor(p.id, acc.token, FB_POST_METRICS);
    const reach = metrics.find((m) => m.key === "post_total_media_view_unique")?.value ?? null;
    const views = metrics.find((m) => m.key === "post_media_view")?.value ?? null;
    const comments = p.comments?.summary?.total_count ?? 0;
    const shares = p.shares?.count ?? 0;
    const interactions = likes + comments + shares;

    return {
      id: p.id,
      platform: "FACEBOOK",
      text: p.message ?? p.story ?? "",
      createdAt: p.created_time,
      permalink: p.permalink_url ?? null,
      mediaType: att?.media_type ?? p.status_type ?? null,
      images,
      videoUrl: att?.media_type === "video" ? (att.media?.source ?? null) : null,
      likes,
      comments,
      shares,
      saves: null,
      reactions,
      metrics,
      unavailable,
      reach,
      views,
      engagementRate: reach ? interactions / reach : null,
      commentsEnabled: null,
      // Only posts the Page itself authored can be edited.
      canEditText: p.from?.id === acc.externalId && !!p.message,
    };
  }

  type IgMedia = {
    id: string;
    caption?: string;
    timestamp: string;
    permalink?: string;
    media_type?: string;
    media_product_type?: string;
    media_url?: string;
    thumbnail_url?: string;
    like_count?: number;
    comments_count?: number;
    is_comment_enabled?: boolean;
    children?: {
      data: {
        media_type?: string;
        media_url?: string;
        thumbnail_url?: string;
      }[];
    };
  };
  const m = await graph.getCached<IgMedia>(postId, acc.token, {
    fields:
      "id,caption,timestamp,permalink,media_type,media_product_type,media_url,thumbnail_url,like_count,comments_count,is_comment_enabled," +
      "children{media_type,media_url,thumbnail_url}",
  });
  const images =
    m.children?.data?.map((c) => (c.media_type === "VIDEO" ? c.thumbnail_url : c.media_url)).filter((x): x is string => !!x) ??
    [m.media_type === "VIDEO" ? m.thumbnail_url : m.media_url].filter((x): x is string => !!x);

  const { metrics, unavailable } = await metricsFor(m.id, acc.token, IG_POST_METRICS);
  const get = (k: string) => metrics.find((x) => x.key === k)?.value ?? null;
  const reach = get("reach");
  const likes = m.like_count ?? 0;
  const comments = m.comments_count ?? 0;
  const shares = get("shares") ?? 0;
  const saves = get("saved");
  const interactions = get("total_interactions") ?? likes + comments + shares + (saves ?? 0);

  return {
    id: m.id,
    platform: "INSTAGRAM",
    text: m.caption ?? "",
    createdAt: m.timestamp,
    permalink: m.permalink ?? null,
    mediaType: m.media_product_type === "REELS" ? "REEL" : (m.media_type ?? null),
    images,
    videoUrl: m.media_type === "VIDEO" ? (m.media_url ?? null) : null,
    likes,
    comments,
    shares,
    saves,
    reactions: [],
    metrics,
    unavailable,
    reach,
    views: get("views"),
    engagementRate: reach ? interactions / reach : null,
    commentsEnabled: m.is_comment_enabled ?? null,
    canEditText: false, // Instagram's API doesn't allow editing captions.
  };
}

export async function editFacebookPostText(acc: OwnedAccount, postId: string, message: string) {
  return graph.post<{ success: boolean }>(postId, acc.token, { message });
}

export async function setInstagramComments(acc: OwnedAccount, mediaId: string, enabled: boolean) {
  return graph.post<{ success: boolean }>(mediaId, acc.token, {
    comment_enabled: enabled,
  });
}

export type TaggedMedia = {
  id: string;
  username: string | null;
  caption: string;
  mediaType: string | null;
  imageUrl: string | null;
  permalink: string | null;
  timestamp: string;
  likes: number;
  comments: number;
};

/** Instagram posts by other accounts that tagged this account. */
export async function getTaggedMedia(acc: OwnedAccount): Promise<TaggedMedia[]> {
  const res = await graph.getCached<{
    data: {
      id: string;
      username?: string;
      caption?: string;
      media_type?: string;
      media_url?: string;
      thumbnail_url?: string;
      permalink?: string;
      timestamp: string;
      like_count?: number;
      comments_count?: number;
    }[];
  }>(`${acc.externalId}/tags`, acc.token, {
    fields: "id,username,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count",
    limit: 30,
  });
  return res.data.map((t) => ({
    id: t.id,
    username: t.username ?? null,
    caption: t.caption ?? "",
    mediaType: t.media_type ?? null,
    imageUrl: t.media_type === "VIDEO" ? (t.thumbnail_url ?? null) : (t.media_url ?? null),
    permalink: t.permalink ?? null,
    timestamp: t.timestamp,
    likes: t.like_count ?? 0,
    comments: t.comments_count ?? 0,
  }));
}
