"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

const icons = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5Z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 10a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7M18 14.5a7 7 0 0 1 4 6.5",
  link: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1",
  pen: "M4 20h4L19 9l-4-4L4 16v4ZM14 6l4 4",
  list: "M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  activity: "M3 12h4l3-8 4 16 3-8h4",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  shield: "M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6l-7-3Zm-3 9 2 2 4-4",
  chat: "M4 5h16v11H8l-4 4V5Zm4 5h8M8 13h5",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1Z",
  tag: "M3 12V4h8l10 10-8 8L3 12Zm5-4h.01",
  play: "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Zm6 3 5 3-5 3V9Z",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7l1-8Z",
  film: "M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4",
  scissors: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8.1 7.9 20 20M8.1 16.1 20 4",
  sparkle: "M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3Zm7 12 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4l3 2",
};

export type NavItem = {
  href: string;
  label: string;
  icon: keyof typeof icons;
  exact?: boolean;
  badge?: string;
};
export type NavGroup = { id: string; label?: string; items: NavItem[] };

// Collapsed sections are remembered per browser.
const KEY = "smsh:nav-collapsed";
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
function read() {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}
function toggleSection(id: string) {
  const set = new Set(read().split(",").filter(Boolean));
  if (set.has(id)) set.delete(id);
  else set.add(id);
  try {
    localStorage.setItem(KEY, [...set].join(","));
  } catch {}
  listeners.forEach((l) => l());
}

export function Nav({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const collapsedRaw = useSyncExternalStore(subscribe, read, () => "");
  const collapsed = new Set(collapsedRaw.split(",").filter(Boolean));
  const isActive = (item: NavItem) => (item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + "/"));

  return (
    <nav className="flex flex-col gap-2" aria-label="Main">
      {groups.map((g) => {
        // Never hide the section that contains the current page.
        const open = !g.label || !collapsed.has(g.id) || g.items.some(isActive);
        return (
          <div key={g.id} className="flex flex-col gap-0.5">
            {g.label && (
              <button
                type="button"
                onClick={() => toggleSection(g.id)}
                aria-expanded={open}
                className="flex items-center justify-between rounded px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-600 md:sb-collapsed:hidden"
              >
                {g.label}
                <svg viewBox="0 0 20 20" className={`h-3 w-3 transition ${open ? "" : "-rotate-90"}`} aria-hidden>
                  <path d="m5 7 5 6 5-6" fill="none" stroke="currentColor" strokeWidth="2" />
                </svg>
              </button>
            )}
            {/* Icon-rail mode: a thin divider instead of the section title. */}
            {g.label && <div className="mx-2 mb-1 hidden h-px bg-slate-100 md:sb-collapsed:block" aria-hidden />}
            {g.items.map((item) => {
              const active = isActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  title={item.label}
                  className={`${open ? "flex" : "hidden md:sb-collapsed:flex"} shrink-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition md:sb-collapsed:justify-center md:sb-collapsed:px-0 md:sb-collapsed:py-2 ${
                    active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-[18px] w-[18px] shrink-0" aria-hidden>
                    <path d={icons[item.icon]} strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="truncate md:sb-collapsed:sr-only">{item.label}</span>
                  {item.badge && (
                    <span className="ml-auto rounded-full bg-indigo-100 px-1.5 text-[10px] font-semibold text-indigo-700 md:sb-collapsed:hidden">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
