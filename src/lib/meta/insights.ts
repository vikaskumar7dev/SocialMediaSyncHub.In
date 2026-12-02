import "server-only";
import { liAccountMetrics } from "@/lib/linkedin/reports";
import { MetaApiError, graph, errorMessage } from "./graph";
import type { OwnedAccount } from "./accounts";
import { getFeed, type FeedItem } from "./content";
import { threadsAccountInsights } from "./threads";
import { channelAnalytics } from "@/lib/google/youtube";

export type Metric = {
  key: string;
  title: string;
  total: number;
  series: { date: string; value: number }[];
};

export type InsightReport = {
  metrics: Metric[];
  unavailable: string[];
  posts: FeedItem[];
  engagement: {
    likes: number;
    comments: number;
    shares: number;
    total: number;
    perPost: number;
  };
  topPost: FeedItem | null;
  error?: string;
};

// Meta renames/deprecates insight metrics often, so each one is requested on its own and
// anything the API rejects is reported as unavailable instead of failing the whole report.
const PAGE_METRICS: [string, string][] = [
  ["page_media_view", "Content views"],
  // Meta retired page_impressions_unique ("reach"); unique content viewers replaces it.
  ["page_total_media_view_unique", "Reach (viewers)"],
  ["page_post_engagements", "Post engagements"],
  ["page_daily_follows_unique", "New follows"],
  ["page_views_total", "Page views"],
  ["page_video_views", "Video views"],
];

const IG_TOTAL_METRICS: [string, string][] = [
  ["reach", "Reach"],
  ["views", "Views"],
  ["accounts_engaged", "Accounts engaged"],
  ["total_interactions", "Interactions"],
  ["profile_views", "Profile views"],
];

type SeriesResp = {
  data: {
    name: string;
    values?: { value: number | Record<string, number>; end_time: string }[];
    total_value?: { value: number };
  }[];
};

function num(v: unknown) {
  if (typeof v === "number") return v;
  if (v && typeof v === "object") return Object.values(v as Record<string, number>).reduce((a, b) => a + (b || 0), 0);
  return 0;
}

function range(days: number) {
  const until = Math.floor(Date.now() / 1000);
  return { since: until - days * 86400, until };
}

async function pageMetric(acc: OwnedAccount, key: string, title: string, days: number): Promise<Metric> {
  const res = await graph.getCached<SeriesResp>(`${acc.externalId}/insights`, acc.token, { metric: key, period: "day", ...range(days) });
  const values = res.data[0]?.values ?? [];
  const series = values.map((v) => ({
    date: v.end_time.slice(0, 10),
    value: num(v.value),
  }));
  return { key, title, total: series.reduce((a, b) => a + b.value, 0), series };
}

async function igTotalMetric(acc: OwnedAccount, key: string, title: string, days: number): Promise<Metric> {
  const res = await graph.getCached<SeriesResp>(`${acc.externalId}/insights`, acc.token, {
    metric: key,
    period: "day",
    metric_type: "total_value",
    ...range(Math.min(days, 30)),
  });
  return {
    key,
    title,
    total: res.data[0]?.total_value?.value ?? 0,
    series: [],
  };
}

async function igFollowerSeries(acc: OwnedAccount, days: number): Promise<Metric> {
  const res = await graph.getCached<SeriesResp>(`${acc.externalId}/insights`, acc.token, {
    metric: "follower_count",
    period: "day",
    ...range(Math.min(days, 30)),
  });
  const series = (res.data[0]?.values ?? []).map((v) => ({
    date: v.end_time.slice(0, 10),
    value: num(v.value),
  }));
  return {
    key: "follower_count",
    title: "New followers",
    total: series.reduce((a, b) => a + b.value, 0),
    series,
  };
}

export async function getInsightReport(acc: OwnedAccount, days = 28): Promise<InsightReport> {
  if (acc.platform === "LINKEDIN") {
    const [ins, posts] = await Promise.all([liAccountMetrics(acc, days), getFeed(acc, 25).catch(() => [] as FeedItem[])]);
    const cutoff = Date.now() - days * 86400 * 1000;
    const recent = posts.filter((p) => new Date(p.createdAt).getTime() >= cutoff);
    const likes = recent.reduce((a, p) => a + p.likes, 0);
    const comments = recent.reduce((a, p) => a + p.comments, 0);
    const total = likes + comments;
    return {
      metrics: ins.metrics,
      unavailable: ins.unavailable,
      posts: recent,
      engagement: { likes, comments, shares: 0, total, perPost: recent.length ? Math.round((total / recent.length) * 10) / 10 : 0 },
      topPost: recent.reduce<FeedItem | null>((b, p) => (!b || p.likes + p.comments > b.likes + b.comments ? p : b), null),
    };
  }
  if (acc.platform === "YOUTUBE") {
    const [metricsRes, posts] = await Promise.all([
      channelAnalytics(acc.token, days).then(
        (m) => ({ m, err: null as string | null }),
        (e) => ({ m: [] as Metric[], err: errorMessage(e) }),
      ),
      getFeed(acc, 25),
    ]);
    const cutoff = Date.now() - days * 86400 * 1000;
    const recent = posts.filter((p) => new Date(p.createdAt).getTime() >= cutoff);
    const likes = recent.reduce((a, p) => a + p.likes, 0);
    const comments = recent.reduce((a, p) => a + p.comments, 0);
    const total = likes + comments;
    return {
      metrics: metricsRes.m,
      unavailable: metricsRes.err ? ["YouTube Analytics: " + metricsRes.err] : [],
      posts: recent,
      engagement: {
        likes,
        comments,
        shares: 0,
        total,
        perPost: recent.length ? Math.round((total / recent.length) * 10) / 10 : 0,
      },
      topPost: recent.reduce<FeedItem | null>((b, p) => (!b || p.likes + p.comments > b.likes + b.comments ? p : b), null),
    };
  }
  if (acc.platform === "THREADS") {
    const [ins, posts] = await Promise.all([threadsAccountInsights(acc.externalId, acc.token, days), getFeed(acc, 25)]);
    const cutoff = Date.now() - days * 86400 * 1000;
    const recent = posts.filter((p) => new Date(p.createdAt).getTime() >= cutoff);
    const likes = recent.reduce((a, p) => a + p.likes, 0);
    const comments = recent.reduce((a, p) => a + p.comments, 0);
    const shares = recent.reduce((a, p) => a + p.shares, 0);
    const total = likes + comments + shares;
    return {
      metrics: ins.metrics,
      unavailable: ins.unavailable,
      posts: recent,
      engagement: {
        likes,
        comments,
        shares,
        total,
        perPost: recent.length ? Math.round((total / recent.length) * 10) / 10 : 0,
      },
      topPost: recent.reduce<FeedItem | null>((b, p) => (!b || p.likes + p.comments + p.shares > b.likes + b.comments + b.shares ? p : b), null),
    };
  }
  const jobs: { key: string; run: () => Promise<Metric> }[] =
    acc.platform === "FACEBOOK"
      ? PAGE_METRICS.map(([k, t]) => ({
          key: k,
          run: () => pageMetric(acc, k, t, days),
        }))
      : [
          ...IG_TOTAL_METRICS.map(([k, t]) => ({
            key: k,
            run: () => igTotalMetric(acc, k, t, days),
          })),
          { key: "follower_count", run: () => igFollowerSeries(acc, days) },
        ];

  const [results, postsResult] = await Promise.all([
    Promise.allSettled(jobs.map((j) => j.run())),
    getFeed(acc, 25).then(
      (p) => ({ ok: true as const, posts: p }),
      (e) => {
        // A dead token means nothing else will work either: let the caller flag the account.
        if (e instanceof MetaApiError && e.isAuthError) throw e;
        return { ok: false as const, error: errorMessage(e) };
      },
    ),
  ]);

  const metrics: Metric[] = [];
  const unavailable: string[] = [];
  results.forEach((r, i) => (r.status === "fulfilled" ? metrics.push(r.value) : unavailable.push(jobs[i].key)));

  const cutoff = Date.now() - days * 86400 * 1000;
  const posts = postsResult.ok ? postsResult.posts.filter((p) => new Date(p.createdAt).getTime() >= cutoff) : [];
  const likes = posts.reduce((a, p) => a + p.likes, 0);
  const comments = posts.reduce((a, p) => a + p.comments, 0);
  const shares = posts.reduce((a, p) => a + p.shares, 0);
  const total = likes + comments + shares;
  const topPost = posts.reduce<FeedItem | null>(
    (best, p) => (!best || p.likes + p.comments + p.shares > best.likes + best.comments + best.shares ? p : best),
    null,
  );

  return {
    metrics,
    unavailable,
    posts,
    engagement: {
      likes,
      comments,
      shares,
      total,
      perPost: posts.length ? Math.round((total / posts.length) * 10) / 10 : 0,
    },
    topPost,
    error: postsResult.ok ? undefined : postsResult.error,
  };
}
