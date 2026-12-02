import type { ReactNode } from "react";

export const fmtDateTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});
export const fmtDate = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
});
export const fmtNum = new Intl.NumberFormat("en-IN");
export const fmtCompact = new Intl.NumberFormat("en-IN", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function PlatformIcon({
  platform,
  className = "h-4 w-4",
}: {
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  className?: string;
}) {
  if (platform === "FACEBOOK") {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-label="Facebook" role="img">
        <circle cx="12" cy="12" r="12" fill="#1877F2" />
        <path fill="#fff" d="M13.4 19.5v-6h2l.3-2.4h-2.3V9.6c0-.7.2-1.2 1.2-1.2h1.2V6.3c-.2 0-1-.1-1.8-.1-1.8 0-3 1.1-3 3.1v1.8H9v2.4h2v6h2.4Z" />
      </svg>
    );
  }
  if (platform === "YOUTUBE") {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-label="YouTube" role="img">
        <rect width="24" height="24" rx="6" fill="#FF0000" />
        <path fill="#fff" d="M10 8.3v7.4l6.2-3.7L10 8.3Z" />
      </svg>
    );
  }
  if (platform === "LINKEDIN") {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-label="LinkedIn" role="img">
        <rect width="24" height="24" rx="5" fill="#0A66C2" />
        <path
          fill="#fff"
          d="M7.1 9.6h2.3V17H7.1V9.6Zm1.2-3.7a1.3 1.3 0 1 1 0 2.7 1.3 1.3 0 0 1 0-2.7ZM10.9 9.6h2.2v1h.1c.3-.6 1.1-1.2 2.2-1.2 2.4 0 2.8 1.6 2.8 3.6V17h-2.3v-3.6c0-.9 0-2-1.2-2s-1.4.9-1.4 1.9V17h-2.3V9.6Z"
        />
      </svg>
    );
  }
  if (platform === "THREADS") {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-label="Threads" role="img">
        <rect width="24" height="24" rx="6" fill="#000" />
        <path
          fill="none"
          stroke="#fff"
          strokeWidth="1.7"
          strokeLinecap="round"
          d="M15.6 11.2c-.3-1.9-1.6-2.9-3.4-2.9-2 0-3.3 1.4-3.3 3.6 0 2.4 1.4 3.9 3.6 3.9 1.9 0 3.2-1 3.2-2.5 0-1.4-1.1-2.2-2.8-2.2-1.4 0-2.3.6-2.3 1.6 0 .9.7 1.4 1.7 1.4 1.4 0 2.3-1.1 2.3-3.1 0-3.2-1.9-5-4.6-5-3.2 0-5.2 2.4-5.2 6.3s2 6.2 5.3 6.2c1.8 0 3.3-.6 4.3-1.8"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-label="Instagram" role="img">
      <defs>
        <linearGradient id="ig-grad" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#FEDA75" />
          <stop offset=".35" stopColor="#FA7E1E" />
          <stop offset=".6" stopColor="#D62976" />
          <stop offset="1" stopColor="#4F5BD5" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill="url(#ig-grad)" />
      <rect x="6" y="6" width="12" height="12" rx="3.5" fill="none" stroke="#fff" strokeWidth="1.6" />
      <circle cx="12" cy="12" r="2.9" fill="none" stroke="#fff" strokeWidth="1.6" />
      <circle cx="15.6" cy="8.4" r=".9" fill="#fff" />
    </svg>
  );
}

export function AccountAvatar({
  name,
  pictureUrl,
  platform,
  size = "md",
}: {
  name: string;
  pictureUrl?: string | null;
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  size?: "sm" | "md" | "lg";
}) {
  const dims = {
    sm: "h-8 w-8 text-xs",
    md: "h-10 w-10 text-sm",
    lg: "h-14 w-14 text-base",
  }[size];
  return (
    <span className={`relative inline-block shrink-0 ${dims}`}>
      {pictureUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={pictureUrl} alt="" className="h-full w-full rounded-full object-cover ring-1 ring-slate-200" />
      ) : (
        <span className="grid h-full w-full place-items-center rounded-full bg-slate-200 font-semibold text-slate-600">{name.slice(0, 1).toUpperCase()}</span>
      )}
      <span className="absolute -right-0.5 -bottom-0.5 rounded-full bg-white p-px">
        <PlatformIcon platform={platform} className={size === "lg" ? "h-5 w-5" : "h-3.5 w-3.5"} />
      </span>
    </span>
  );
}

const STATUS_STYLES: Record<string, string> = {
  ACTIVE: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  PUBLISHED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  SCHEDULED: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  PUBLISHING: "bg-sky-50 text-sky-700 ring-sky-200",
  DRAFT: "bg-slate-100 text-slate-600 ring-slate-200",
  CANCELLED: "bg-slate-100 text-slate-500 ring-slate-200",
  FAILED: "bg-red-50 text-red-700 ring-red-200",
  EXPIRED: "bg-amber-50 text-amber-700 ring-amber-200",
  DISCONNECTED: "bg-slate-100 text-slate-500 ring-slate-200",
  REMOVED: "bg-red-50 text-red-700 ring-red-200",
};

const STATUS_LABELS: Record<string, string> = {
  REMOVED: "Deleted on platform",
};

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_STYLES[status] ?? STATUS_STYLES.DRAFT}`}>
      {STATUS_LABELS[status] ?? status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
        {description && <p className="mt-0.5 text-[13px] text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className = "" }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl bg-white shadow-sm ring-1 ring-slate-200 ${className}`}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-xl bg-white px-4 py-3 shadow-sm ring-1 ring-slate-200">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</dd>
      {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center">
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {children && <div className="mx-auto mt-1 max-w-md text-sm text-slate-500">{children}</div>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Tiny bar chart for a daily series (no chart library needed). */
export function MiniBars({ series, label }: { series: { date: string; value: number }[]; label: string }) {
  if (!series.length) return null;
  const max = Math.max(1, ...series.map((p) => p.value));
  return (
    <div className="mt-3 flex h-12 items-end gap-px" role="img" aria-label={`${label} per day`}>
      {series.map((p) => (
        <div
          key={p.date}
          title={`${p.date}: ${fmtNum.format(p.value)}`}
          className="flex-1 rounded-t-sm bg-indigo-500/80 hover:bg-indigo-600"
          style={{ height: `${Math.max(4, (p.value / max) * 100)}%` }}
        />
      ))}
    </div>
  );
}

export const btn = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-60",
  secondary:
    "inline-flex items-center justify-center gap-2 rounded-lg bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 shadow-sm ring-1 ring-slate-300 transition hover:bg-slate-50 disabled:opacity-60",
  ghost: "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900",
  danger: "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50",
};
