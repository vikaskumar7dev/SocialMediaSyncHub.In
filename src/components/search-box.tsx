"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/**
 * Search field that updates ?q= as you type (debounced), resets to page 1 and keeps other filters.
 * Shows a spinner while the new results load. Press "/" anywhere to focus it, Esc to clear.
 */
export function SearchBox({ placeholder = "Search…", defaultValue = "", param = "q" }: { placeholder?: string; defaultValue?: string; param?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [value, setValue] = useState(defaultValue);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const push = (v: string) => {
    const q = new URLSearchParams(params.toString());
    if (v.trim()) q.set(param, v.trim());
    else q.delete(param);
    q.delete("page");
    q.delete("batch");
    const s = q.toString();
    startTransition(() => router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false }));
  };

  const onChange = (v: string) => {
    setValue(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => push(v), 350);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <div className="relative w-full sm:w-72">
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400">
        <path
          fillRule="evenodd"
          d="M9 3.5a5.5 5.5 0 1 0 3.47 9.77l3.63 3.63a.75.75 0 1 0 1.06-1.06l-3.63-3.63A5.5 5.5 0 0 0 9 3.5ZM5 9a4 4 0 1 1 8 0 4 4 0 0 1-8 0Z"
          clipRule="evenodd"
        />
      </svg>
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            if (timer.current) clearTimeout(timer.current);
            push(value);
          } else if (e.key === "Escape" && value) {
            onChange("");
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={100}
        className="h-9 w-full rounded-lg border-0 bg-white pr-16 pl-9 text-sm text-slate-900 shadow-sm ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-500"
      />
      <span className="absolute top-1/2 right-2.5 flex -translate-y-1/2 items-center gap-1.5">
        {pending ? (
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" aria-label="Searching" />
        ) : (
          !value && <kbd className="rounded border border-slate-200 px-1.5 text-[10px] text-slate-400">/</kbd>
        )}
      </span>
    </div>
  );
}
