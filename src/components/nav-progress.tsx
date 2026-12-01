"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

const here = () => `${location.pathname}?${location.search.replace(/^\?/, "")}`;

/**
 * Thin bar at the top of the window while a page is loading after a link click,
 * so slow pages (reports, inbox) give feedback immediately. Pure CSS animation:
 * it creeps towards 90% while waiting and completes once the URL changes.
 */
export function NavProgress() {
  const current = `${usePathname()}?${useSearchParams().toString()}`;
  // The URL we were on when a navigation started; the run counter restarts the animation.
  const [nav, setNav] = useState<{ from: string; run: number } | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
      if (url.pathname === location.pathname && url.search === location.search) return;
      setNav((n) => ({ from: here(), run: (n?.run ?? 0) + 1 }));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!nav) return null;
  const loading = nav.from === current;

  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5">
      <style>{`
        @keyframes navprogress-creep { from { width: 8% } to { width: 90% } }
        @keyframes navprogress-done { from { width: 90%; opacity: 1 } 60% { width: 100%; opacity: 1 } to { width: 100%; opacity: 0 } }
      `}</style>
      <div
        key={`${nav.run}-${loading ? "l" : "d"}`}
        className="h-full bg-indigo-500 shadow-[0_0_8px_rgba(99,102,241,0.7)]"
        style={{
          animation: loading ? "navprogress-creep 10s cubic-bezier(0.1, 0.7, 0.2, 1) forwards" : "navprogress-done 450ms ease-out forwards",
        }}
      />
    </div>
  );
}
