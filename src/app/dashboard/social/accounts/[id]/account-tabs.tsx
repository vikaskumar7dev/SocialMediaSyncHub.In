"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function AccountTabs({ accountId, platform }: { accountId: string; platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN" }) {
  const pathname = usePathname();
  const base = `/dashboard/social/accounts/${accountId}`;
  const tabs = [
    { href: base, label: "Overview" },
    { href: `${base}/audience`, label: "Audience & best time" },
    ...(platform === "INSTAGRAM" ? [{ href: `${base}/tagged`, label: "Tagged" }] : []),
  ];
  return (
    <nav className="flex gap-1 border-b border-slate-200 print:hidden">
      {tabs.map((t) => {
        const active = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${active ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
