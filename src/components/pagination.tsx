import Link from "next/link";

export const PAGE_SIZES = [10, 20, 50, 100] as const;

type Search = Record<string, string | string[] | undefined>;

/** Read ?page= and ?size= safely (size limited to PAGE_SIZES). */
export function readPaging(sp: Search, defaultSize: number = 20) {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const size = Number(one(sp.size));
  const pageSize = (PAGE_SIZES as readonly number[]).includes(size) ? size : defaultSize;
  const page = Math.max(1, Math.floor(Number(one(sp.page)) || 1));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

/** Build a URL that keeps the current filters and changes only the given params. */
export function hrefWith(basePath: string, sp: Search, change: Record<string, string | number | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (val !== undefined && val !== "") q.set(k, val);
  }
  for (const [k, v] of Object.entries(change)) {
    if (v === null || v === "") q.delete(k);
    else q.set(k, String(v));
  }
  // Page 1 is the default; keep URLs tidy.
  if (q.get("page") === "1") q.delete("page");
  const s = q.toString();
  return s ? `${basePath}?${s}` : basePath;
}

/** Numbered pages with the current one in the middle: 1 … 4 5 [6] 7 8 … 20 */
function pageList(page: number, pages: number): (number | "gap")[] {
  const out: (number | "gap")[] = [];
  const from = Math.max(2, page - 2);
  const to = Math.min(pages - 1, page + 2);
  out.push(1);
  if (from > 2) out.push("gap");
  for (let p = from; p <= to; p++) out.push(p);
  if (to < pages - 1) out.push("gap");
  if (pages > 1) out.push(pages);
  return out;
}

export function Pagination({
  basePath,
  searchParams,
  page,
  pageSize,
  total,
  noun = "items",
}: {
  basePath: string;
  searchParams: Search;
  page: number;
  pageSize: number;
  total: number;
  noun?: string;
}) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  const href = (p: number) => hrefWith(basePath, searchParams, { page: p });
  const base = "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm";

  return (
    <nav aria-label="Pagination" className="flex flex-col gap-3 border-t border-slate-200 pt-4 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="text-slate-500">
        {page > pages ? (
          <>This page is empty. </>
        ) : (
          <>
            Showing <span className="font-medium text-slate-700">{first.toLocaleString()}</span>–
            <span className="font-medium text-slate-700">{last.toLocaleString()}</span> of{" "}
          </>
        )}
        <span className="font-medium text-slate-700">{total.toLocaleString()}</span> {noun}
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 text-slate-500">
          <span className="mr-1 hidden sm:inline">Per page</span>
          {PAGE_SIZES.map((s) => (
            <Link
              key={s}
              href={hrefWith(basePath, searchParams, { size: s, page: null })}
              scroll={false}
              aria-current={s === pageSize ? "true" : undefined}
              className={`${base} ${s === pageSize ? "bg-slate-900 text-white" : "hover:bg-slate-100"}`}
            >
              {s}
            </Link>
          ))}
        </div>

        {pages > 1 && (
          <div className="flex items-center gap-1">
            {page > 1 ? (
              <Link href={href(page - 1)} className={`${base} text-slate-600 hover:bg-slate-100`} aria-label="Previous page">
                ←
              </Link>
            ) : (
              <span className={`${base} text-slate-300`} aria-hidden>
                ←
              </span>
            )}
            {pageList(page, pages).map((p, i) =>
              p === "gap" ? (
                <span key={`gap${i}`} className="px-1 text-slate-400">
                  …
                </span>
              ) : (
                <Link
                  key={p}
                  href={href(p)}
                  aria-current={p === page ? "page" : undefined}
                  className={`${base} ${p === page ? "bg-indigo-600 font-medium text-white" : "text-slate-700 hover:bg-slate-100"}`}
                >
                  {p}
                </Link>
              ),
            )}
            {page < pages ? (
              <Link href={href(page + 1)} className={`${base} text-slate-600 hover:bg-slate-100`} aria-label="Next page">
                →
              </Link>
            ) : (
              <span className={`${base} text-slate-300`} aria-hidden>
                →
              </span>
            )}
          </div>
        )}
      </div>
    </nav>
  );
}
