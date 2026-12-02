import "server-only";
import { graph, errorMessage, MetaApiError } from "./graph";
import type { OwnedAccount } from "./accounts";
import { getFeed } from "./content";
import { threadsDemographic } from "./threads";
import { viewerDemographics } from "@/lib/google/youtube";

export type Breakdown = {
  key: "age" | "gender" | "city" | "country";
  rows: { label: string; value: number }[];
};

export type AudienceReport = {
  demographics: Breakdown[];
  demographicsNote: string | null;
  /** Recent posts with timestamp + engagement; bucketed into a heatmap in the browser's time zone. */
  posts: { createdAt: string; engagement: number }[];
  postsError: string | null;
};

type DemoResp = {
  data: {
    total_value?: {
      breakdowns?: {
        dimension_keys?: string[];
        results?: { dimension_values: string[]; value: number }[];
      }[];
    };
  }[];
};

const GENDER: Record<string, string> = {
  F: "Women",
  M: "Men",
  U: "Unspecified",
};

async function igDemographic(acc: OwnedAccount, key: Breakdown["key"]): Promise<Breakdown> {
  const base = {
    metric: "follower_demographics",
    period: "lifetime",
    metric_type: "total_value",
    timeframe: "last_30_days",
  };
  let res: DemoResp;
  try {
    res = await graph.getCached<DemoResp>(`${acc.externalId}/insights`, acc.token, { ...base, breakdown: key });
  } catch (e) {
    // Meta's docs show both "breakdown" and "breakdowns"; try the other spelling once.
    if (e instanceof MetaApiError && e.code === 100) {
      res = await graph.getCached<DemoResp>(`${acc.externalId}/insights`, acc.token, { ...base, breakdowns: key });
    } else throw e;
  }
  const b = res.data[0]?.total_value?.breakdowns?.[0];
  const idx = Math.max(0, (b?.dimension_keys ?? []).indexOf(key));
  const rows = (b?.results ?? [])
    .map((r) => {
      const raw = r.dimension_values[idx] ?? r.dimension_values[r.dimension_values.length - 1];
      return {
        label: key === "gender" ? (GENDER[raw] ?? raw) : raw,
        value: r.value,
      };
    })
    .sort((a, z) => (key === "age" ? a.label.localeCompare(z.label) : z.value - a.value))
    .slice(0, key === "city" || key === "country" ? 10 : 20);
  return { key, rows };
}

export async function getAudienceReport(acc: OwnedAccount): Promise<AudienceReport> {
  const postsPromise = getFeed(acc, 100).then(
    (items) => ({
      posts: items.map((p) => ({
        createdAt: p.createdAt,
        engagement: p.likes + p.comments + p.shares,
      })),
      error: null,
    }),
    (e) => {
      if (e instanceof MetaApiError && e.isAuthError) throw e;
      return { posts: [], error: errorMessage(e) };
    },
  );

  let demographics: Breakdown[] = [];
  let demographicsNote: string | null = null;
  if (acc.platform === "YOUTUBE") {
    try {
      const d = await viewerDemographics(acc.token);
      demographics = (
        [
          { key: "age", rows: d.age },
          { key: "gender", rows: d.gender },
          { key: "country", rows: d.country },
        ] as Breakdown[]
      ).filter((b) => b.rows.length);
      demographicsNote = demographics.length
        ? "YouTube viewers over the last 90 days (age and gender in % of views)."
        : "YouTube has no viewer demographics for this channel yet (it needs enough views).";
    } catch (e) {
      demographicsNote = `YouTube didn't return viewer demographics: ${errorMessage(e)}`;
    }
  } else if (acc.platform === "THREADS") {
    if ((acc.followers ?? 0) < 100) {
      demographicsNote = "Threads only shares follower demographics for profiles with at least 100 followers.";
    } else {
      const keys = ["age", "gender", "country", "city"] as const;
      const results = await Promise.allSettled(keys.map((k) => threadsDemographic(acc.externalId, acc.token, k)));
      demographics = results
        .map((r, i) =>
          r.status === "fulfilled"
            ? {
                key: keys[i],
                rows: r.value.sort((a, b) => b.value - a.value).slice(0, keys[i] === "age" || keys[i] === "gender" ? 20 : 10),
              }
            : null,
        )
        .filter((b): b is Breakdown => !!b && b.rows.length > 0);
      if (!demographics.length) demographicsNote = "Threads has no demographic data for this profile yet.";
    }
  } else if (acc.platform === "INSTAGRAM") {
    if ((acc.followers ?? 0) < 100) {
      demographicsNote = "Instagram only shares follower demographics for accounts with at least 100 followers.";
    } else {
      const results = await Promise.allSettled((["age", "gender", "country", "city"] as const).map((k) => igDemographic(acc, k)));
      demographics = results
        .filter((r): r is PromiseFulfilledResult<Breakdown> => r.status === "fulfilled")
        .map((r) => r.value)
        .filter((b) => b.rows.length);
      const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (!demographics.length) {
        demographicsNote = failed
          ? `Instagram didn't return demographics: ${errorMessage(failed.reason)}`
          : "Instagram has no demographic data for this account yet.";
      }
    }
  } else if (acc.platform === "LINKEDIN") {
    demographicsNote = acc.externalId.startsWith("urn:li:organization:")
      ? "LinkedIn reports Page follower demographics as industry/function/region codes, which aren't shown here yet. The best-time analysis below uses your Page posts."
      : "LinkedIn doesn't give apps audience data for personal profiles. The best-time analysis below uses posts published from SocialMediaSyncHub.";
  } else {
    demographicsNote =
      "Meta removed Facebook Page audience demographics (age, gender, location) from the API in 2024, so they can't be shown for Pages. The best-time analysis below still works.";
  }

  const p = await postsPromise;
  return {
    demographics,
    demographicsNote,
    posts: p.posts,
    postsError: p.error,
  };
}
