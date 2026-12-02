import "server-only";
import type { OwnedAccount } from "@/lib/meta/accounts";
import { errorMessage } from "@/lib/meta/graph";
import type { Metric } from "@/lib/meta/insights";
import type { PostReport } from "@/lib/meta/post-report";
import { fromLittleText, getPost, isOrg, orgFollowerGains, orgShareStats, postShareStats, postUrl, socialMetadata, type ShareStats } from "./api";
import { liFeedItem } from "./content";

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Company Page analytics (organic): daily impressions, reach, clicks, reactions, comments, reposts and new followers. */
export async function liAccountMetrics(acc: OwnedAccount, days: number): Promise<{ metrics: Metric[]; unavailable: string[] }> {
  if (!isOrg(acc.externalId)) {
    return {
      metrics: [],
      unavailable: ["LinkedIn doesn't give apps analytics for personal profiles. Connect a company Page (Community Management API) for analytics."],
    };
  }
  // LinkedIn's data runs up to 2 days before today.
  const until = Date.now() - 2 * DAY;
  const since = until - Math.min(days, 365) * DAY;
  const unavailable: string[] = [];
  const metrics: Metric[] = [];

  try {
    const rows = await orgShareStats(acc.token, acc.externalId, since, until);
    const series = (k: keyof ShareStats) =>
      rows.map((r) => ({
        date: day(r.timeRange?.start ?? since),
        value: Math.round((r.totalShareStatistics?.[k] ?? 0) * (k === "engagement" ? 10000 : 1)) / (k === "engagement" ? 100 : 1),
      }));
    const add = (key: keyof ShareStats, title: string) => {
      const s = series(key);
      metrics.push({
        key: `li_${key}`,
        title,
        total:
          key === "engagement" ? (s.length ? Math.round((s.reduce((a, b) => a + b.value, 0) / s.length) * 100) / 100 : 0) : s.reduce((a, b) => a + b.value, 0),
        series: s,
      });
    };
    add("impressionCount", "Impressions");
    add("uniqueImpressionsCount", "Unique impressions");
    add("clickCount", "Clicks");
    add("likeCount", "Reactions");
    add("commentCount", "Comments");
    add("shareCount", "Reposts");
    add("engagement", "Engagement rate (%)");
  } catch (e) {
    unavailable.push(`Page post statistics: ${errorMessage(e)}`);
  }
  try {
    const gains = await orgFollowerGains(acc.token, acc.externalId, since, until);
    const s = gains.map((g) => ({
      date: day(g.timeRange?.start ?? since),
      value: (g.followerGains?.organicFollowerGain ?? 0) + (g.followerGains?.paidFollowerGain ?? 0),
    }));
    metrics.push({ key: "li_followers", title: "New followers", total: s.reduce((a, b) => a + b.value, 0), series: s });
  } catch (e) {
    unavailable.push(`Follower statistics: ${errorMessage(e)}`);
  }
  return { metrics, unavailable };
}

export async function liPostReport(acc: OwnedAccount, postUrn: string): Promise<PostReport> {
  const org = isOrg(acc.externalId);
  const [item, meta, stats, post] = await Promise.all([
    liFeedItem(acc, postUrn),
    socialMetadata(acc.token, [postUrn]),
    org ? postShareStats(acc.token, acc.externalId, postUrn).catch(() => null) : Promise.resolve(null),
    org ? getPost(acc.token, postUrn).catch(() => null) : Promise.resolve(null),
  ]);
  const likes = meta[postUrn]?.likes ?? stats?.likeCount ?? 0;
  const comments = meta[postUrn]?.comments ?? stats?.commentCount ?? 0;
  const shares = stats?.shareCount ?? 0;
  const reach = stats?.uniqueImpressionsCount ?? null;
  const metrics = stats
    ? [
        { key: "impressions", title: "Impressions", value: stats.impressionCount ?? 0, hint: "Times the post was shown" },
        { key: "unique", title: "Unique impressions", value: stats.uniqueImpressionsCount ?? 0, hint: "Members who saw it" },
        { key: "clicks", title: "Clicks", value: stats.clickCount ?? 0 },
        { key: "reactions", title: "Reactions", value: stats.likeCount ?? likes },
        { key: "comments", title: "Comments", value: stats.commentCount ?? comments },
        { key: "reposts", title: "Reposts", value: stats.shareCount ?? 0 },
      ]
    : [];
  return {
    id: postUrn,
    platform: "LINKEDIN",
    text: post ? fromLittleText(post.commentary ?? "") : item.text,
    createdAt: item.createdAt,
    permalink: postUrl(postUrn),
    mediaType: item.mediaType,
    images: item.imageUrl ? [item.imageUrl] : [],
    videoUrl: null,
    likes,
    comments,
    shares,
    saves: null,
    reactions: [],
    metrics,
    unavailable: org
      ? stats
        ? []
        : ["LinkedIn post statistics (needs rw_organization_admin and a Page admin role)"]
      : ["LinkedIn gives no statistics for profile posts to apps."],
    reach,
    views: stats?.impressionCount ?? null,
    engagementRate: reach ? (likes + comments + shares + (stats?.clickCount ?? 0)) / reach : null,
    commentsEnabled: null,
    canEditText: false,
  };
}
