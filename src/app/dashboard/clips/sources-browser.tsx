"use client";

import { useActionState, useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClipJob, followChannel, unfollowChannel } from "@/app/actions/clips";
import { fmtTime } from "@/lib/clips/types";
import type { SourceItem, SourcesResult } from "@/lib/clips/sources";

type Channel = { id: string; platform: string; name: string; pictureUrl: string | null };

const PLATFORMS = [
  { id: "all", label: "All" },
  { id: "youtube", label: "YouTube" },
  { id: "facebook", label: "Facebook" },
  { id: "instagram", label: "Instagram" },
  { id: "twitch", label: "Twitch" },
] as const;
const KINDS = [
  { id: "all", label: "Everything" },
  { id: "live", label: "🔴 Live now" },
  { id: "past-live", label: "Past lives" },
  { id: "upload", label: "Uploads" },
  { id: "reel", label: "Reels" },
  { id: "clip", label: "Clips" },
] as const;
const KIND_BADGE: Record<string, string> = {
  live: "bg-red-600",
  "past-live": "bg-slate-800",
  upload: "bg-slate-700",
  reel: "bg-pink-600",
  clip: "bg-purple-600",
};
const KIND_LABEL: Record<string, string> = { live: "LIVE", "past-live": "Past live", upload: "Video", reel: "Reel", clip: "Clip" };
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

export function SourcesBrowser({ channels }: { channels: Channel[] }) {
  const router = useRouter();
  const [data, setData] = useState<SourcesResult | null>(null);
  // Bump to reload; `loading` is true until the response for the current version arrives.
  const [version, setVersion] = useState(0);
  const [loadedVersion, setLoadedVersion] = useState(-1);
  const loading = loadedVersion !== version;
  const [platform, setPlatform] = useState<string>("all");
  const [kind, setKind] = useState<string>("all");
  const [sort, setSort] = useState<"top" | "latest">("top");
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [follow, followAction, following] = useActionState(followChannel, undefined);
  const [, startUnfollow] = useTransition();
  const [followPlatform, setFollowPlatform] = useState("youtube");
  const [followText, setFollowText] = useState("");

  const load = () => setVersion((v) => v + 1);
  useEffect(() => {
    let alive = true;
    fetch("/api/clips/sources", { cache: "no-store" })
      .then((r) => r.json() as Promise<SourcesResult>)
      .then((d) => alive && setData(d))
      .catch(() => undefined)
      .finally(() => alive && setLoadedVersion(version));
    return () => {
      alive = false;
    };
  }, [version]);
  // Reload after following a channel.
  const [seenFollow, setSeenFollow] = useState(follow);
  if (follow !== seenFollow) {
    setSeenFollow(follow);
    if (follow?.ok) {
      setVersion((v) => v + 1);
      setFollowText("");
    }
  }

  const items = useMemo(() => {
    const list = (data?.items ?? []).filter((i) => (platform === "all" || i.platform === platform) && (kind === "all" || i.kind === kind));
    const score = (i: SourceItem) => i.views ?? i.likes ?? -1;
    return list.sort((a, b) =>
      a.kind === "live" && b.kind !== "live"
        ? -1
        : b.kind === "live" && a.kind !== "live"
          ? 1
          : sort === "top"
            ? score(b) - score(a) || b.publishedAt.localeCompare(a.publishedAt)
            : b.publishedAt.localeCompare(a.publishedAt),
    );
  }, [data, platform, kind, sort]);

  async function clip(item: SourceItem) {
    if (!item.owned && !confirm(`Clip “${item.title}” from ${item.channel}?\n\nOnly continue if you own this video or have permission to use it.`)) return;
    setStarting(item.id);
    setError(null);
    const fd = new FormData();
    fd.set("url", item.url);
    fd.set("rights", "1");
    fd.set("title", item.title);
    fd.set("count", "5");
    fd.set("minSeconds", "20");
    fd.set("maxSeconds", "60");
    fd.set("aspect", "9:16");
    fd.set("captions", "1");
    fd.set("liveMinutes", "10");
    const r = await createClipJob(undefined, fd);
    setStarting(null);
    if (r?.ok && r.id) router.push(`/dashboard/clips/${r.id}`);
    else setError(r?.error ?? "Couldn't start.");
  }

  return (
    <section className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900">Sources: your channels &amp; streams</h2>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="ml-auto rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
        >
          {loading ? "Loading…" : "↻ Refresh"}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        {PLATFORMS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setPlatform(p.id)}
            className={`rounded-full px-2.5 py-1 font-medium ring-1 ${platform === p.id ? "bg-indigo-600 text-white ring-indigo-600" : "text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
          >
            {p.label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-slate-200" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1 text-[12px]">
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as "top")} className="rounded-md border border-slate-300 px-2 py-1 text-[12px]">
          <option value="top">Top (most viewed)</option>
          <option value="latest">Latest</option>
        </select>
      </div>

      {error && <p className="text-[12px] text-red-600">{error}</p>}
      {data?.errors.length ? <p className="text-[11px] text-amber-700">Some sources couldn&apos;t be read: {data.errors.join(" · ").slice(0, 400)}</p> : null}

      {loading && !data ? (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-44 animate-pulse rounded-lg bg-slate-100" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="py-4 text-center text-[12px] text-slate-500">No videos here yet. Connect accounts in Connections, or follow a channel below.</p>
      ) : (
        <div className="grid max-h-[34rem] gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {items.slice(0, 60).map((i) => (
            <article key={i.id} className="flex flex-col overflow-hidden rounded-lg ring-1 ring-slate-200">
              <div className="relative aspect-video bg-slate-900">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {i.thumbnail && <img src={i.thumbnail} alt="" className="h-full w-full object-cover" loading="lazy" />}
                <span className={`absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-white ${KIND_BADGE[i.kind]}`}>
                  {KIND_LABEL[i.kind]}
                </span>
                {i.durationSec ? (
                  <span className="absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1 text-[10px] text-white">{fmtTime(i.durationSec)}</span>
                ) : null}
              </div>
              <div className="flex flex-1 flex-col gap-0.5 p-2">
                <p className="line-clamp-2 text-[12px] font-medium text-slate-900">{i.title}</p>
                <p className="text-[11px] text-slate-500">
                  {i.channel} · {i.platform}
                  {i.views !== null && ` · ${compact.format(i.views)} ${i.kind === "live" ? "watching" : "views"}`}
                  {i.views === null && i.likes !== null && ` · ${compact.format(i.likes)} likes`}
                </p>
                <button
                  type="button"
                  onClick={() => clip(i)}
                  disabled={!!starting}
                  className="mt-auto rounded-md bg-indigo-600 px-2 py-1 text-[12px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {starting === i.id ? "Starting…" : i.kind === "live" ? "✂ Record & clip" : "✂ Clip this"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Followed channels */}
      <div className="space-y-2 border-t border-slate-100 pt-3">
        <p className="text-[12px] font-semibold text-slate-800">Follow more channels</p>
        <form action={followAction} className="flex flex-wrap gap-1.5">
          <select
            name="platform"
            value={followPlatform}
            onChange={(e) => setFollowPlatform(e.target.value)}
            className="rounded-md border border-slate-300 px-2 py-1 text-[12px]"
          >
            <option value="youtube">YouTube</option>
            <option value="twitch">Twitch</option>
          </select>
          <input
            name="channel"
            required
            value={followText}
            onChange={(e) => setFollowText(e.target.value)}
            placeholder={followPlatform === "youtube" ? "search a channel name (e.g. MrBeast), @handle or URL" : "channel name or URL (e.g. shroud)"}
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-[12px]"
          />
          <button disabled={following} className="rounded-md bg-slate-800 px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-50">
            {following ? "Searching…" : followPlatform === "youtube" ? "Search / Follow" : "Follow"}
          </button>
          {follow?.choices && follow.choices.length > 0 && (
            <div className="grid w-full gap-1.5 sm:grid-cols-2">
              {follow.choices.map((c) => (
                <button
                  key={c.id}
                  name="pick"
                  value={c.id}
                  formNoValidate
                  disabled={following}
                  className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-left text-[12px] hover:border-slate-400 disabled:opacity-50"
                >
                  {c.picture ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.picture} alt="" className="h-7 w-7 shrink-0 rounded-full" />
                  ) : (
                    <span className="h-7 w-7 shrink-0 rounded-full bg-slate-200" />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-slate-800">{c.title}</span>
                    <span className="block truncate text-[11px] text-slate-500">{c.handle ?? c.id}</span>
                  </span>
                  <span className="ml-auto shrink-0 text-[11px] font-semibold text-slate-700">Follow</span>
                </button>
              ))}
            </div>
          )}
        </form>
        {follow?.message && (
          <p className={`text-[11px] ${follow.ok ? "text-emerald-700" : follow.choices?.length ? "text-slate-600" : "text-red-600"}`}>{follow.message}</p>
        )}
        {data && !data.twitchConfigured && followPlatform === "twitch" && (
          <p className="text-[11px] text-slate-500">
            Twitch needs TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET (free app at dev.twitch.tv → Your Console → Register Your Application).
          </p>
        )}
        {channels.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {channels.map((c) => (
              <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 py-0.5 pr-1 pl-2 text-[11px] text-slate-700">
                {c.platform === "twitch" ? "🟣" : "▶️"} {c.name}
                <button
                  type="button"
                  aria-label={`Unfollow ${c.name}`}
                  onClick={() =>
                    startUnfollow(async () => {
                      const fd = new FormData();
                      fd.set("id", c.id);
                      await unfollowChannel(fd);
                      router.refresh();
                      load();
                    })
                  }
                  className="rounded-full px-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
