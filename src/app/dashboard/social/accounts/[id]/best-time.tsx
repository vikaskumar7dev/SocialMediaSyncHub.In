"use client";

import { useMemo } from "react";
import { useIsClient } from "@/components/use-is-client";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SLOTS = [
  { label: "12–3am", from: 0 },
  { label: "3–6am", from: 3 },
  { label: "6–9am", from: 6 },
  { label: "9am–12", from: 9 },
  { label: "12–3pm", from: 12 },
  { label: "3–6pm", from: 15 },
  { label: "6–9pm", from: 18 },
  { label: "9pm–12", from: 21 },
];

/**
 * Average engagement per post by weekday × 3-hour slot, computed in the viewer's local time zone
 * from the account's own recent posts.
 */
export function BestTimeHeatmap(props: { posts: { createdAt: string; engagement: number }[] }) {
  // Buckets use the viewer's time zone, so render in the browser only.
  const isClient = useIsClient();
  if (!isClient) return <div className="h-72 animate-pulse rounded-lg bg-slate-100" />;
  return <Heatmap {...props} />;
}

function Heatmap({ posts }: { posts: { createdAt: string; engagement: number }[] }) {
  const { grid, max, best, tz } = useMemo(() => {
    const sums = Array.from({ length: 7 }, () => Array(8).fill(0) as number[]);
    const counts = Array.from({ length: 7 }, () => Array(8).fill(0) as number[]);
    for (const p of posts) {
      const d = new Date(p.createdAt);
      const day = (d.getDay() + 6) % 7; // Monday first
      const slot = Math.floor(d.getHours() / 3);
      sums[day][slot] += p.engagement;
      counts[day][slot] += 1;
    }
    const grid = sums.map((row, i) =>
      row.map((s, j) => ({
        avg: counts[i][j] ? s / counts[i][j] : null,
        n: counts[i][j],
      })),
    );
    const cells = grid.flatMap((row, i) => row.map((c, j) => ({ ...c, day: i, slot: j }))).filter((c) => c.avg !== null);
    const max = Math.max(1, ...cells.map((c) => c.avg!));
    // Rank by average, but prefer slots with more than one post as evidence.
    const best = [...cells].sort((a, b) => b.avg! * Math.min(b.n, 3) - a.avg! * Math.min(a.n, 3)).slice(0, 3);
    return {
      grid,
      max,
      best,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
  }, [posts]);

  if (posts.length < 5) {
    return (
      <p className="text-sm text-slate-500">
        Not enough posts to suggest a time yet ({posts.length} found). Recommendations appear once the account has at least 5 posts.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {best.map((b, i) => (
          <span key={i} className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-medium text-emerald-800 ring-1 ring-emerald-200">
            {i === 0 ? "★ " : ""}
            {DAYS[b.day]} {SLOTS[b.slot].label} · avg {b.avg!.toFixed(1)} interactions ({b.n} post{b.n > 1 ? "s" : ""})
          </span>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr>
              <th />
              {SLOTS.map((s) => (
                <th key={s.label} className="px-1 pb-1 font-normal text-slate-500">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, i) => (
              <tr key={DAYS[i]}>
                <th className="pr-2 text-right font-medium text-slate-600">{DAYS[i]}</th>
                {row.map((c, j) => (
                  <td key={j} className="p-0.5">
                    <div
                      title={c.avg === null ? "No posts" : `${c.n} post(s), avg ${c.avg.toFixed(1)} interactions`}
                      className="grid h-8 w-16 place-items-center rounded text-[11px] tabular-nums"
                      style={{
                        background: c.avg === null ? "rgb(241 245 249)" : `rgba(79, 70, 229, ${0.12 + 0.88 * (c.avg / max)})`,
                        color: c.avg !== null && c.avg / max > 0.5 ? "white" : "rgb(71 85 105)",
                      }}
                    >
                      {c.avg === null ? "" : c.avg.toFixed(c.avg < 10 ? 1 : 0)}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Average interactions per post by when it was published, from the last {posts.length} posts. Times are in your time zone ({tz}).
      </p>
    </div>
  );
}
