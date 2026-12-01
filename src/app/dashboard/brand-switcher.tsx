"use client";

import Link from "next/link";
import { useTransition } from "react";
import { setActiveBrand } from "@/app/actions/brands";

type Brand = { id: string; name: string; color: string; accounts: number };

/** Sidebar brand selector: filters accounts and their data in every module. */
export function BrandSwitcher({ brands, active, unassigned }: { brands: Brand[]; active: string; unassigned: number }) {
  const [pending, start] = useTransition();
  const current = brands.find((b) => b.id === active);
  return (
    <div className="w-full space-y-1">
      <label htmlFor="brand-switch" className="block px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400 md:sb-collapsed:hidden">
        Brand
      </label>
      <div className="flex items-center gap-2 md:sb-collapsed:justify-center" title={current ? `Brand: ${current.name}` : active === "none" ? "No brand" : "All brands"}>
        <span
          className="h-3 w-3 shrink-0 rounded-full ring-1 ring-black/10 md:sb-collapsed:h-5 md:sb-collapsed:w-5"
          style={{
            background: current?.color ?? (active === "none" ? "#94A3B8" : "conic-gradient(#4F46E5,#DB2777,#059669,#F59E0B,#4F46E5)"),
          }}
          aria-hidden
        />
        <select
          id="brand-switch"
          value={active}
          disabled={pending}
          onChange={(e) => start(() => setActiveBrand(e.target.value))}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[13px] font-medium text-slate-800 outline-none focus:border-indigo-500 disabled:opacity-60 md:sb-collapsed:hidden"
        >
          <option value="all">All brands</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} ({b.accounts})
            </option>
          ))}
          {unassigned > 0 && <option value="none">No brand ({unassigned})</option>}
        </select>
      </div>
      <Link href="/dashboard/social/brands" className="hidden px-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-500 md:block">
        Manage brands &amp; groups
      </Link>
    </div>
  );
}
