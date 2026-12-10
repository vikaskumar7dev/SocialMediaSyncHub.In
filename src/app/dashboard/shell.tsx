"use client";

import Link from "next/link";
import { Suspense, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Logo, LogoMark } from "@/components/logo";

/**
 * Dashboard frame: sidebar (expanded / icon rail / hidden on desktop, slide-in drawer on mobile)
 * and a sticky header with a hamburger, page title and quick actions.
 *
 * The desktop mode is stored in localStorage and mirrored on <html data-sidebar>, which the
 * `sb-collapsed:` / `sb-hidden:` Tailwind variants style. An inline script applies it before
 * paint so a collapsed sidebar never flashes open.
 */

type Mode = "expanded" | "collapsed" | "hidden";
const KEY = "smsh:sidebar";
const MODES: Mode[] = ["expanded", "collapsed", "hidden"];

const listeners = new Set<() => void>();
const readMode = (): Mode => {
  const m = typeof document !== "undefined" ? document.documentElement.dataset.sidebar : undefined;
  return MODES.includes(m as Mode) ? (m as Mode) : "expanded";
};
function setMode(m: Mode) {
  document.documentElement.dataset.sidebar = m;
  try {
    localStorage.setItem(KEY, m);
  } catch {}
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

// Header title for the current page.
const TITLES: [string, string][] = [
  ["/dashboard/create", "Create with AI"],
  ["/dashboard/video", "Video Studio"],
  ["/dashboard/clips", "Clips"],
  ["/dashboard/ai", "AI models & keys"],
  ["/dashboard/automations/runs", "Run history"],
  ["/dashboard/automations/connectors", "Connectors"],
  ["/dashboard/automations/new", "New automation"],
  ["/dashboard/automations", "Automations"],
  ["/dashboard/social/compose", "Create post"],
  ["/dashboard/social/calendar", "Calendar"],
  ["/dashboard/social/posts", "Posts"],
  ["/dashboard/social/inbox", "Inbox"],
  ["/dashboard/social/reports", "Reports"],
  ["/dashboard/social/activity", "Activity"],
  ["/dashboard/social/brands", "Brands & groups"],
  ["/dashboard/social/connections", "Connections"],
  ["/dashboard/social/meta", "Meta account"],
  ["/dashboard/social/whatsapp", "WhatsApp"],
  ["/dashboard/social/accounts", "Social account"],
  ["/dashboard/social", "Social accounts"],
  ["/dashboard/profile", "Profile"],
  ["/dashboard/users", "Users"],
  ["/dashboard", "Overview"],
];
const titleFor = (path: string) => TITLES.find(([p]) => path === p || path.startsWith(p + "/"))?.[1] ?? "Dashboard";

function Icon({ d, className = "h-[18px] w-[18px]" }: { d: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={d} />
    </svg>
  );
}

export function Shell({ sidebar, user, children }: { sidebar: ReactNode; user: ReactNode; children: ReactNode }) {
  const mode = useSyncExternalStore(subscribe, readMode, () => "expanded" as Mode);
  // Mobile drawer. It closes when a link inside it is tapped (see onClick on the aside).
  const [drawer, setDrawer] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  // Keyboard: Ctrl/Cmd+B toggles the sidebar, Esc closes the mobile drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (window.matchMedia("(min-width: 768px)").matches) setMode(readMode() === "expanded" ? "collapsed" : "expanded");
        else setDrawer((d) => !d);
      }
      if (e.key === "Escape") setDrawer(false);
    };
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const hamburger = () => {
    if (window.matchMedia("(min-width: 768px)").matches) setMode(mode === "hidden" ? "expanded" : mode === "expanded" ? "collapsed" : "hidden");
    else setDrawer((d) => !d);
  };
  const nextLabel = mode === "expanded" ? "Collapse sidebar" : mode === "collapsed" ? "Hide sidebar" : "Show sidebar";

  return (
    <div className="flex min-h-full flex-1 bg-slate-50">
      {/* Mobile backdrop */}
      {drawer && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setDrawer(false)}
          className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[1px] md:hidden"
        />
      )}

      <aside
        aria-label="Sidebar"
        onClick={(e) => (e.target as Element).closest("a") && setDrawer(false)}
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-200 bg-white shadow-xl transition-[transform,width] duration-200 md:sticky md:top-0 md:z-auto md:h-screen md:w-56 md:translate-x-0 md:shadow-none md:sb-collapsed:w-[3.75rem] md:sb-hidden:hidden ${
          drawer ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-slate-100 px-3 md:sb-collapsed:justify-center md:sb-collapsed:px-0">
          <Link href="/dashboard" className="min-w-0 text-[14px]" title="SocialMediaSyncHub">
            <span className="md:sb-collapsed:hidden">
              <Logo />
            </span>
            <LogoMark className="hidden h-7 w-7 md:sb-collapsed:block" />
          </Link>
          <button
            type="button"
            onClick={() => setDrawer(false)}
            aria-label="Close menu"
            className="ml-auto rounded-md p-1 text-slate-500 hover:bg-slate-100 md:hidden"
          >
            <Icon d="M6 6l12 12M18 6 6 18" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3 md:sb-collapsed:px-1.5">{sidebar}</div>
        <button
          type="button"
          onClick={() => setMode(mode === "collapsed" ? "expanded" : "collapsed")}
          className="hidden h-9 shrink-0 items-center gap-2 border-t border-slate-100 px-4 text-xs text-slate-500 hover:bg-slate-50 hover:text-slate-800 md:flex md:sb-collapsed:justify-center md:sb-collapsed:px-0"
          title={mode === "collapsed" ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
        >
          <Icon d={mode === "collapsed" ? "m9 6 6 6-6 6" : "m15 6-6 6 6 6"} className="h-4 w-4" />
          <span className="md:sb-collapsed:hidden">Collapse</span>
          <kbd className="ml-auto rounded border border-slate-200 px-1 text-[10px] text-slate-400 md:sb-collapsed:hidden">Ctrl B</kbd>
        </button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`sticky top-0 z-30 flex h-12 shrink-0 items-center gap-2 border-b bg-white/90 px-3 backdrop-blur supports-[backdrop-filter]:bg-white/75 md:px-4 ${
            scrolled ? "border-slate-200 shadow-sm" : "border-slate-200/70"
          }`}
        >
          <button
            type="button"
            onClick={hamburger}
            aria-label="Toggle menu"
            title={`${nextLabel} (Ctrl+B)`}
            aria-expanded={drawer || mode === "expanded"}
            className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <Icon d="M4 6h16M4 12h16M4 18h16" />
          </button>
          <span className="flex items-center gap-1.5 md:hidden md:sb-hidden:flex">
            <LogoMark className="h-6 w-6" />
          </span>
          <Suspense>
            <HeaderTitle />
          </Suspense>

          <div className="ml-auto flex items-center gap-1.5">
            <Suspense>
              <CreatePostLink />
            </Suspense>
            <Link href="/dashboard/social/inbox" title="Inbox" className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              <Icon d="M4 5h16v11H8l-4 4V5Zm4 5h8M8 13h5" />
            </Link>
            <Link
              href="/dashboard/social/calendar"
              title="Calendar"
              className="hidden rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:block"
            >
              <Icon d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
            </Link>
            <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:block" />
            {user}
          </div>
        </header>
        <main className="flex-1 px-3 py-3 md:px-4 md:py-4">{children}</main>
      </div>

      <BackToTop />
    </div>
  );
}

// Parts that read the URL live in their own Suspense boundaries (required for dynamic routes).
function HeaderTitle() {
  return <p className="truncate text-sm font-semibold text-slate-800">{titleFor(usePathname())}</p>;
}
function CreatePostLink() {
  if (usePathname() === "/dashboard/social/compose") return null;
  return (
    <Link
      href="/dashboard/social/compose"
      className="hidden items-center gap-1.5 rounded-md bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 sm:inline-flex"
    >
      <Icon d="M12 5v14M5 12h14" className="h-3.5 w-3.5" /> Create post
    </Link>
  );
}

/** Small "back to top" button after scrolling down long pages. */
function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 600);
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  if (!show) return null;
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      aria-label="Back to top"
      className="fixed right-4 bottom-4 z-30 grid h-9 w-9 place-items-center rounded-full bg-white text-slate-600 shadow-lg ring-1 ring-slate-200 hover:text-slate-900"
    >
      <Icon d="m6 15 6-6 6 6" className="h-4 w-4" />
    </button>
  );
}
