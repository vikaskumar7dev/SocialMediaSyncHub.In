"use client";

import Link from "next/link";
import { useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reschedulePost } from "@/app/actions/social";
import { PlatformIcon } from "@/components/social";
import { useIsClient } from "@/components/use-is-client";

export type CalendarViewMode = "month" | "week" | "day";

export type CalendarPost = {
  id: string;
  status: string;
  postType: "FEED" | "REEL" | "STORY";
  message: string;
  at: string;
  accountId: string;
  accountLabel: string;
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  externalId: string | null;
  batchId: string;
  thumb: string | null;
};

const STATUS_STYLE: Record<string, string> = {
  SCHEDULED: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  DRAFT: "bg-white text-slate-700 ring-slate-300 border border-dashed border-slate-300",
  PUBLISHED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  PUBLISHING: "bg-sky-50 text-sky-800 ring-sky-200",
  FAILED: "bg-red-50 text-red-800 ring-red-200",
  REMOVED: "bg-red-50 text-red-700 ring-red-200 line-through",
  CANCELLED: "bg-slate-50 text-slate-400 ring-slate-200 line-through",
};
const TYPE_BADGE: Record<string, string> = { REEL: "Reel", STORY: "Story" };

const movable = (s: string) => s === "SCHEDULED" || s === "DRAFT";
const pad = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7)); // Monday
const HOURS = Array.from({ length: 24 }, (_, h) => h);

const scheduleHref = (at: Date) => `/dashboard/social/compose?at=${encodeURIComponent(at.toISOString())}`;

/** Default time for "schedule on this day": 9:00, or the next full hour if that has passed. */
function defaultSlot(day: Date) {
  const nine = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9);
  const now = new Date();
  if (nine.getTime() > now.getTime() + 10 * 60_000) return nine;
  const next = new Date(now);
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return dayKey(next) === dayKey(day) ? next : null;
}

/** New time for a post dropped on a day (keep time of day) or on an hour slot (keep minutes). */
function dropTarget(post: CalendarPost, day: Date, hour?: number) {
  const old = new Date(post.at);
  const when = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour ?? old.getHours(), old.getMinutes());
  if (when.getTime() === old.getTime() && post.status === "SCHEDULED") return null;
  if (when.getTime() < Date.now() + 60_000 && hour === undefined) when.setHours(9, 0, 0, 0);
  return when;
}

export function CalendarView(props: { view: CalendarViewMode; date: string | null; posts: CalendarPost[] }) {
  // Days and times depend on the viewer's time zone, so the calendar renders in the browser only.
  const isClient = useIsClient();
  if (!isClient) return <div className="h-[40rem] animate-pulse rounded-xl bg-slate-200/70" />;
  return <Calendar {...props} />;
}

type DropZone = (
  key: string,
  day: Date,
  hour?: number,
  disabled?: boolean,
) => {
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
};

function Calendar({ view, date, posts }: { view: CalendarViewMode; date: string | null; posts: CalendarPost[] }) {
  const router = useRouter();
  const anchor = useMemo(() => (date ? new Date(`${date}T00:00:00`) : startOfDay(new Date())), [date]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [optimistic, moveOptimistic] = useOptimistic(posts, (state, move: { id: string; at: string }) =>
    state.map((p) => (p.id === move.id ? { ...p, at: move.at, status: "SCHEDULED" } : p)),
  );

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarPost[]>();
    for (const p of optimistic) {
      if (hidden.has(p.platform)) continue;
      const k = dayKey(new Date(p.at));
      map.set(k, [...(map.get(k) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.at.localeCompare(b.at));
    return map;
  }, [optimistic, hidden]);

  const now = new Date();
  const today = dayKey(now);
  const href = (v: CalendarViewMode, d: Date) => `/dashboard/social/calendar?view=${v}&date=${dayKey(d)}`;
  const step = (dir: -1 | 1) =>
    view === "month" ? new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1) : addDays(anchor, dir * (view === "week" ? 7 : 1));

  const weekStart = startOfWeek(anchor);
  const title =
    view === "month"
      ? anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : view === "week"
        ? `${weekStart.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – ${addDays(weekStart, 6).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
        : anchor.toLocaleDateString(undefined, {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          });

  function drop(postId: string, day: Date, hour?: number) {
    const post = optimistic.find((p) => p.id === postId);
    if (!post || !movable(post.status)) return;
    const when = dropTarget(post, day, hour);
    if (!when) return;
    setMessage(null);
    startTransition(async () => {
      moveOptimistic({ id: postId, at: when.toISOString() });
      const res = await reschedulePost(postId, when.toISOString());
      setMessage(
        res.ok
          ? {
              ok: true,
              text: `Moved to ${when.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}.`,
            }
          : { ok: false, text: res.message ?? "Couldn't move the post." },
      );
      router.refresh();
    });
  }

  const dropZone: DropZone = (key, day, hour, disabled = false) => ({
    onDragOver: (e) => {
      if (disabled) return;
      e.preventDefault();
      setDragOver(key);
    },
    onDragLeave: () => setDragOver((v) => (v === key ? null : v)),
    onDrop: (e) => {
      e.preventDefault();
      setDragOver(null);
      drop(e.dataTransfer.getData("text/post-id"), day, hour);
    },
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link href={href(view, step(-1))} className="rounded-lg px-2.5 py-1.5 text-sm ring-1 ring-slate-300 hover:bg-slate-50" aria-label="Previous">
            ←
          </Link>
          <Link href={href(view, step(1))} className="rounded-lg px-2.5 py-1.5 text-sm ring-1 ring-slate-300 hover:bg-slate-50" aria-label="Next">
            →
          </Link>
          <Link href={href(view, now)} className="rounded-lg px-2.5 py-1.5 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50">
            Today
          </Link>
          <h2 className="ml-2 text-lg font-semibold text-slate-900">{title}</h2>
        </div>
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-sm">
          {(["month", "week", "day"] as const).map((v) => (
            <Link
              key={v}
              href={href(v, anchor)}
              aria-current={view === v ? "page" : undefined}
              className={`rounded-md px-3 py-1 font-medium capitalize ${view === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
            >
              {v}
            </Link>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        {(["FACEBOOK", "INSTAGRAM", "THREADS"] as const).map((pl) => (
          <label key={pl} className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={!hidden.has(pl)}
              onChange={() =>
                setHidden((h) => {
                  const n = new Set(h);
                  if (n.has(pl)) n.delete(pl);
                  else n.add(pl);
                  return n;
                })
              }
            />
            <PlatformIcon platform={pl} className="h-3.5 w-3.5" /> {pl.charAt(0) + pl.slice(1).toLowerCase()}
          </label>
        ))}
        <span className="flex flex-wrap items-center gap-1.5 text-slate-500">
          {["SCHEDULED", "PUBLISHED", "DRAFT", "FAILED"].map((s) => (
            <span key={s} className={`rounded px-1.5 py-0.5 ring-1 ${STATUS_STYLE[s]}`}>
              {s.charAt(0) + s.slice(1).toLowerCase()}
            </span>
          ))}
        </span>
      </div>

      {message && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm ring-1 ${message.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200"}`}
        >
          {message.text}
        </p>
      )}

      {view === "month" ? (
        <MonthGrid anchor={anchor} byDay={byDay} today={today} dragOver={dragOver} dropZone={dropZone} />
      ) : (
        <TimeGrid
          days={view === "week" ? Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)) : [anchor]}
          byDay={byDay}
          today={today}
          now={now}
          dragOver={dragOver}
          dropZone={dropZone}
          compact={view === "week"}
        />
      )}

      <p className="text-xs text-slate-500">
        Times are in your time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Click an empty future day or time to schedule a post there.
      </p>
    </div>
  );
}

function PostChip({ p, showTime = true, large = false }: { p: CalendarPost; showTime?: boolean; large?: boolean }) {
  const href =
    p.status === "PUBLISHED" && p.externalId
      ? `/dashboard/social/accounts/${p.accountId}/posts/${encodeURIComponent(p.externalId)}`
      : `/dashboard/social/posts?batch=${p.batchId}`;
  const time = new Date(p.at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <Link
      href={href}
      onClick={(e) => e.stopPropagation()}
      draggable={movable(p.status)}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/post-id", p.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      title={`${p.accountLabel} · ${p.status.toLowerCase()} · ${time}\n${p.message}`}
      className={`flex items-center gap-1 rounded px-1 py-0.5 ring-1 ${large ? "text-xs" : "text-[11px]"} ${STATUS_STYLE[p.status] ?? STATUS_STYLE.DRAFT} ${
        movable(p.status) ? "cursor-grab active:cursor-grabbing" : ""
      }`}
    >
      <PlatformIcon platform={p.platform} className="h-3 w-3 shrink-0" />
      {showTime && <span className="shrink-0 tabular-nums">{time}</span>}
      {TYPE_BADGE[p.postType] && <span className="shrink-0 rounded bg-black/10 px-1 text-[10px] font-medium">{TYPE_BADGE[p.postType]}</span>}
      {large && <span className="shrink-0 font-medium">{p.accountLabel}</span>}
      <span className="truncate">{p.message || "(media)"}</span>
    </Link>
  );
}

function MonthGrid({
  anchor,
  byDay,
  today,
  dragOver,
  dropZone,
}: {
  anchor: Date;
  byDay: Map<string, CalendarPost[]>;
  today: string;
  dragOver: string | null;
  dropZone: DropZone;
}) {
  const router = useRouter();
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const start = startOfWeek(first);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const weekdays = Array.from({ length: 7 }, (_, i) => addDays(start, i).toLocaleDateString(undefined, { weekday: "short" }));
  const todayStart = startOfDay(new Date()).getTime();

  return (
    <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="grid min-w-[56rem] grid-cols-7 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
        {weekdays.map((d) => (
          <div key={d} className="px-2 py-2">
            {d}
          </div>
        ))}
      </div>
      <div className="grid min-w-[56rem] grid-cols-7">
        {days.map((d) => {
          const k = dayKey(d);
          const inMonth = d.getMonth() === anchor.getMonth();
          const items = byDay.get(k) ?? [];
          const past = d.getTime() < todayStart;
          const slot = past ? null : defaultSlot(d);
          return (
            <div
              key={k}
              {...dropZone(k, d, undefined, past)}
              onClick={() => slot && router.push(scheduleHref(slot))}
              role={slot ? "button" : undefined}
              aria-label={slot ? `Schedule a post on ${d.toLocaleDateString(undefined, { dateStyle: "full" })}` : undefined}
              className={`group min-h-28 border-r border-b border-slate-100 p-1.5 ${inMonth ? "" : "bg-slate-50/60"} ${slot ? "cursor-pointer hover:bg-indigo-50/40" : ""} ${
                dragOver === k ? "bg-indigo-50 ring-2 ring-indigo-300 ring-inset" : ""
              }`}
            >
              <div className="mb-1 flex items-center justify-between">
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full text-xs ${k === today ? "bg-indigo-600 font-semibold text-white" : inMonth ? "text-slate-700" : "text-slate-400"}`}
                >
                  {d.getDate()}
                </span>
                {slot && <span className="text-[11px] font-medium text-indigo-600 opacity-0 group-hover:opacity-100">+ Schedule</span>}
              </div>
              <ul className="space-y-1">
                {items.slice(0, 4).map((p) => (
                  <li key={p.id}>
                    <PostChip p={p} />
                  </li>
                ))}
                {items.length > 4 && (
                  <li className="px-1 text-[11px] text-slate-500">
                    <Link href={`/dashboard/social/calendar?view=day&date=${k}`} onClick={(e) => e.stopPropagation()} className="hover:text-slate-800">
                      +{items.length - 4} more
                    </Link>
                  </li>
                )}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimeGrid({
  days,
  byDay,
  today,
  now,
  dragOver,
  dropZone,
  compact,
}: {
  days: Date[];
  byDay: Map<string, CalendarPost[]>;
  today: string;
  now: Date;
  dragOver: string | null;
  dropZone: DropZone;
  compact: boolean;
}) {
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const showsToday = days.some((d) => dayKey(d) === today);
  const focusHour = showsToday ? Math.max(0, now.getHours() - 1) : 8;
  // Open at the working day (or just before "now") instead of midnight.
  useEffect(() => {
    const el = scroller.current;
    const row = el?.querySelector<HTMLElement>(`[data-hour="${focusHour}"]`);
    if (el && row) el.scrollTop = row.offsetTop; // offsetParent is the (relative) scroller
  }, [focusHour, days.length]);
  const hourLabel = (h: number) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: "numeric" });
  const cols = `4rem repeat(${days.length}, minmax(0, 1fr))`;

  return (
    <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className={compact ? "min-w-[56rem]" : ""}>
        <div className="grid border-b border-slate-200 bg-slate-50 text-xs" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => (
            <Link
              key={dayKey(d)}
              href={`/dashboard/social/calendar?view=day&date=${dayKey(d)}`}
              className={`px-2 py-2 font-medium ${dayKey(d) === today ? "text-indigo-700" : "text-slate-600"} hover:text-slate-900`}
            >
              {d.toLocaleDateString(undefined, compact ? { weekday: "short", day: "numeric" } : { weekday: "long", day: "numeric", month: "long" })}
              <span className="ml-1 text-slate-400">({(byDay.get(dayKey(d)) ?? []).length})</span>
            </Link>
          ))}
        </div>
        <div ref={scroller} className="relative max-h-[42rem] overflow-y-auto">
          {HOURS.map((h) => (
            <div key={h} data-hour={h} className="grid border-b border-slate-100" style={{ gridTemplateColumns: cols }}>
              <div className="px-2 pt-1 text-right text-[11px] tabular-nums text-slate-400">{hourLabel(h)}</div>
              {days.map((d) => {
                const slotStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h);
                const slotEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h + 1);
                const k = `${dayKey(d)}-${h}`;
                const items = (byDay.get(dayKey(d)) ?? []).filter((p) => new Date(p.at).getHours() === h);
                const future = slotEnd.getTime() > now.getTime() + 10 * 60_000;
                // Top of the hour, or (if this hour has started) 15 minutes from now rounded to 5 minutes.
                const at =
                  slotStart.getTime() > now.getTime() + 10 * 60_000 ? slotStart : new Date(Math.ceil((now.getTime() + 15 * 60_000) / 300_000) * 300_000);
                const isNowRow = dayKey(d) === today && now.getHours() === h;
                return (
                  <div
                    key={k}
                    {...dropZone(k, d, h, !future)}
                    onClick={() => future && router.push(scheduleHref(at))}
                    role={future ? "button" : undefined}
                    aria-label={future ? `Schedule a post at ${at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : undefined}
                    className={`group relative min-h-12 border-l border-slate-100 p-1 ${future ? "cursor-pointer hover:bg-indigo-50/50" : "bg-slate-50/50"} ${
                      dragOver === k ? "bg-indigo-50 ring-2 ring-indigo-300 ring-inset" : ""
                    }`}
                  >
                    {isNowRow && (
                      <div
                        className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500"
                        style={{ top: `${(now.getMinutes() / 60) * 100}%` }}
                        aria-hidden
                      />
                    )}
                    <ul className="space-y-1">
                      {items.map((p) => (
                        <li key={p.id}>
                          <PostChip p={p} large={!compact} />
                        </li>
                      ))}
                    </ul>
                    {future && !items.length && (
                      <span className="absolute inset-0 hidden items-center justify-center text-[11px] font-medium text-indigo-600 group-hover:flex">
                        +{" "}
                        {at.toLocaleTimeString(undefined, {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
