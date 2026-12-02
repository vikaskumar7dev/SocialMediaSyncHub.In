import { MIN_INTERVAL_MINUTES, type Schedule } from "./types";

// Next-run calculation for schedule triggers, in the automation's time zone (no external date library).

/** Minutes the given time zone is ahead of UTC at instant `at`. */
function tzOffsetMinutes(at: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** UTC instant for a wall-clock time in a time zone (handles DST by re-checking the offset). */
function zonedTime(y: number, m: number, d: number, hh: number, mm: number, timeZone: string) {
  const guess = Date.UTC(y, m, d, hh, mm);
  let t = guess - tzOffsetMinutes(new Date(guess), timeZone) * 60_000;
  t = guess - tzOffsetMinutes(new Date(t), timeZone) * 60_000;
  return new Date(t);
}

/** Calendar date (y, m, d, weekday) of an instant in a time zone. */
function zonedDate(at: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { y: +p.year, m: +p.month - 1, d: +p.day, wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The first run strictly after `from`. */
export function nextRunAfter(s: Schedule, timeZone: string, from = new Date()): Date {
  if (s.kind === "interval") {
    const minutes = Math.max(MIN_INTERVAL_MINUTES, s.unit === "hours" ? s.every * 60 : s.every);
    return new Date(from.getTime() + minutes * 60_000);
  }
  const [hh, mm] = s.time.split(":").map(Number);
  const days = s.kind === "daily" ? [0, 1, 2, 3, 4, 5, 6] : s.days;
  for (let i = 0; i <= 8; i++) {
    const day = zonedDate(new Date(from.getTime() + i * 86_400_000), timeZone);
    if (!days.includes(day.wd)) continue;
    const at = zonedTime(day.y, day.m, day.d, hh, mm, timeZone);
    if (at.getTime() > from.getTime()) return at;
  }
  return new Date(from.getTime() + 86_400_000);
}

/** Template variables for "now" in the automation's time zone. */
export function nowVars(timeZone: string, at = new Date()) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone, ...o }).format(at);
  return { date: f({ dateStyle: "medium" }), time: f({ timeStyle: "short" }), weekday: f({ weekday: "long" }), iso: at.toISOString() };
}
