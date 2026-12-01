"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** Avatar button in the header with a small account menu. */
export function UserMenuButton({
  name,
  email,
  initials,
  isAdmin,
  signOut,
}: {
  name: string;
  email: string;
  initials: string;
  isAdmin: boolean;
  signOut: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const item = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-100";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${name} · ${email}`}
        className="grid h-8 w-8 place-items-center rounded-full bg-indigo-100 text-xs font-semibold text-indigo-700 ring-2 ring-transparent transition hover:ring-indigo-200"
      >
        {initials}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-1.5 w-60 rounded-lg bg-white p-1 shadow-lg ring-1 ring-slate-200">
          <div className="border-b border-slate-100 px-2 py-1.5">
            <p className="truncate text-[13px] font-semibold text-slate-900">{name}</p>
            <p className="truncate text-xs text-slate-500">{email}</p>
          </div>
          <div className="py-1" onClick={() => setOpen(false)}>
            <Link href="/dashboard/profile" role="menuitem" className={item}>
              Profile &amp; security
            </Link>
            <Link href="/dashboard/social/connections" role="menuitem" className={item}>
              Connections
            </Link>
            {isAdmin && (
              <Link href="/dashboard/users" role="menuitem" className={item}>
                Users
              </Link>
            )}
          </div>
          <p className="flex items-center justify-between border-t border-slate-100 px-2 py-1.5 text-[11px] text-slate-400">
            Toggle sidebar <kbd className="rounded border border-slate-200 px-1">Ctrl B</kbd>
          </p>
          <p className="flex items-center justify-between px-2 pb-1.5 text-[11px] text-slate-400">
            Search on a list <kbd className="rounded border border-slate-200 px-1">/</kbd>
          </p>
          <form action={signOut} className="border-t border-slate-100 pt-1">
            <button type="submit" role="menuitem" className={`${item} text-red-600 hover:bg-red-50`}>
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
