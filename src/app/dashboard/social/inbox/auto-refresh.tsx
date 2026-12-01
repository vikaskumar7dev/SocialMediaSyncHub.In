"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * While some inbox sources are still loading, re-render the page every few seconds so new
 * items appear as they arrive. Navigates to `href` (the current view without ?refresh=1),
 * so it never triggers a fresh fetch from Meta/Google itself.
 */
export function AutoRefresh({ href, everyMs = 2500 }: { href: string; everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setTimeout(() => {
      // Don't jump around while the user is typing a reply.
      const el = document.activeElement;
      if (el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && (el as HTMLInputElement).type !== "search"))) {
        router.refresh();
        return;
      }
      router.replace(href, { scroll: false });
    }, everyMs);
    return () => clearTimeout(t);
  }, [href, everyMs, router]);
  return null;
}
