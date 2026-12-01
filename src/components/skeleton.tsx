/**
 * Loading placeholders shaped like the real content, so pages don't jump when data arrives.
 * Pure markup (no hooks) — safe in server components, loading.tsx files and Suspense fallbacks.
 */

export function Skeleton({ className = "", style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden style={style} className={`animate-pulse rounded-md bg-slate-200/80 ${className}`} />;
}

/** Wraps placeholders so screen readers hear "Loading…" once instead of nothing. */
export function SkeletonRegion({ label = "Loading…", children, className = "" }: { label?: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

export function PageHeaderSkeleton({ actions = 1 }: { actions?: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="flex gap-2">
        {Array.from({ length: actions }, (_, i) => (
          <Skeleton key={i} className="h-9 w-28" />
        ))}
      </div>
    </div>
  );
}

export function StatCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-3 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-7 w-16" />
        </div>
      ))}
    </div>
  );
}

export function TabsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className="flex gap-4 border-b border-slate-200 pb-2">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-5 w-20" />
      ))}
    </div>
  );
}

/** Cards with a thumbnail, a title line and two text lines (posts, media). */
export function PostListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <ul className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex gap-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
          <Skeleton className="h-20 w-20 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-3">
            <div className="flex items-center gap-2">
              <Skeleton className="h-6 w-6 rounded-full" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
            <div className="flex gap-2 pt-1">
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-7 w-16" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Simple rows (activity log, inbox list, users). */
export function RowsSkeleton({ rows = 8, avatar = false }: { rows?: number; avatar?: boolean }) {
  return (
    <div className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-5 py-3.5">
          {avatar ? <Skeleton className="h-9 w-9 shrink-0 rounded-full" /> : <Skeleton className="h-2 w-2 shrink-0 rounded-full" />}
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className={`h-3 ${i % 2 ? "w-1/2" : "w-2/3"}`} />
          </div>
          <Skeleton className="h-3 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/** Grid of account / brand cards. */
export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="space-y-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A chart card: title + bars. */
export function ChartSkeleton({ height = "h-56" }: { height?: string }) {
  const bars = [40, 65, 30, 80, 55, 70, 45, 90, 60, 35, 75, 50];
  return (
    <div className="space-y-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <Skeleton className="h-4 w-40" />
      <div className={`flex items-end gap-2 ${height}`}>
        {bars.map((h, i) => (
          <div key={i} className="flex-1 animate-pulse rounded-t bg-slate-200/80" style={{ height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}

/** Month grid for the calendar. */
export function CalendarSkeleton() {
  return (
    <div className="space-y-3">
      <div className="flex justify-between">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-8 w-56" />
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-xl bg-slate-200 ring-1 ring-slate-200">
        {Array.from({ length: 35 }, (_, i) => (
          <div key={i} className="h-24 space-y-2 bg-white p-2">
            <Skeleton className="h-3 w-5" />
            {i % 4 === 1 && <Skeleton className="h-4 w-full" />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Inbox: list on the left, conversation on the right. */
export function InboxSkeleton() {
  return (
    <div className="space-y-4">
      <TabsSkeleton count={8} />
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <RowsSkeleton rows={9} avatar />
        <div className="hidden space-y-4 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200 lg:block">
          <div className="flex items-center gap-3">
            <Skeleton className="h-10 w-10 rounded-full" />
            <Skeleton className="h-4 w-40" />
          </div>
          {[60, 40, 70, 35, 55].map((w, i) => (
            <div key={i} className={`flex ${i % 2 ? "justify-end" : ""}`}>
              <Skeleton className="h-10 rounded-2xl" style={{ width: `${w}%` }} />
            </div>
          ))}
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    </div>
  );
}

/** Form-like page (composer, settings). */
export function FormSkeleton({ fields = 5 }: { fields?: number }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-5 rounded-xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className={i === 1 ? "h-32 w-full" : "h-10 w-full"} />
          </div>
        ))}
        <Skeleton className="h-10 w-40" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </div>
  );
}
