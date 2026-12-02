"use client";

import { useEffect, useId, useRef, useState } from "react";

type Suggestion = {
  username: string;
  name?: string;
  picture?: string | null;
  followers?: number;
  source: "yours" | "recent" | "lookup";
};

const USERNAME = /^[A-Za-z0-9._]{1,30}$/;
const clean = (s: string) =>
  s
    .trim()
    .replace(/^@+/, "")
    .replace(/[,\s]+$/, "");
const compact = new Intl.NumberFormat("en", { notation: "compact" });

/** Turn the stored "a, b, c" value into a list (and back). The server reads the same format. */
export const parseCollaborators = (v: string) =>
  v
    .split(/[\s,]+/)
    .map((u) => u.replace(/^@/, ""))
    .filter(Boolean);

/**
 * Instagram collaborator picker: type a username, press Enter or comma (or pick a suggestion) to add it
 * as a chip. Backspace on an empty field removes the last chip. Suggestions come from your own
 * accounts, collaborators you used before, and a profile lookup of the exact username typed.
 */
export function CollaboratorInput({
  value,
  onChange,
  max = 3,
  name = "collaborators",
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  max?: number;
  name?: string;
  id?: string;
}) {
  const chips = parseCollaborators(value);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<{ q: string; suggestions: Suggestion[]; note: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [known, setKnown] = useState<Record<string, Suggestion>>({});
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const full = chips.length >= max;
  const q = clean(text);

  // Debounced search. Outdated answers (the user kept typing) are ignored rather than aborted:
  // aborting fetches shows up as an AbortError in the Next.js dev overlay.
  const latest = useRef(0);
  useEffect(() => {
    if (!open || full) return;
    const t = setTimeout(
      async () => {
        const ticket = ++latest.current;
        const stale = () => ticket !== latest.current;
        setLoading(true);
        try {
          const res = await fetch(`/api/instagram/profiles?q=${encodeURIComponent(q)}`);
          if (!res.ok) throw new Error();
          const data = (await res.json()) as { suggestions: Suggestion[]; lookupNote: string | null };
          if (stale()) return;
          setResults({ q, suggestions: data.suggestions, note: data.lookupNote });
          setKnown((k) => {
            const next = { ...k };
            for (const s of data.suggestions) if (s.picture || s.name) next[s.username.toLowerCase()] = s;
            return next;
          });
          setActive(0);
        } catch {
          if (!stale()) setResults({ q, suggestions: [], note: "Couldn't search right now. You can still type a username." });
        } finally {
          if (!stale()) setLoading(false);
        }
      },
      q ? 400 : 0,
    );
    return () => clearTimeout(t);
  }, [q, open, full]);

  const add = (raw: string) => {
    const u = clean(raw);
    if (!u) return false;
    if (!USERNAME.test(u)) {
      setError("Usernames can only use letters, numbers, dots and underscores (max 30).");
      return false;
    }
    if (chips.some((c) => c.toLowerCase() === u.toLowerCase())) {
      setError(`@${u} is already added.`);
      setText("");
      return false;
    }
    if (full) {
      setError(`Instagram allows at most ${max} collaborators.`);
      return false;
    }
    onChange([...chips, u].join(", "));
    setText("");
    setError("");
    return true;
  };
  const remove = (u: string) => {
    onChange(chips.filter((c) => c !== u).join(", "));
    setError("");
    input.current?.focus();
  };

  const shown = (results?.suggestions ?? []).filter((s) => !chips.some((c) => c.toLowerCase() === s.username.toLowerCase()));
  // Offer the typed text itself when no suggestion matches it exactly.
  const offerTyped = q && USERNAME.test(q) && !shown.some((s) => s.username.toLowerCase() === q.toLowerCase());
  const options: Suggestion[] = [...shown, ...(offerTyped ? [{ username: q, source: "lookup" as const }] : [])];
  const showList = open && !full && (options.length > 0 || loading || !!results?.note);

  return (
    <div className="relative">
      {/* What the form submits; same "a, b, c" format the server already parses. */}
      <input type="hidden" name={name} value={chips.join(", ")} />
      <div
        onClick={() => input.current?.focus()}
        className={`flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border bg-white px-2 py-1.5 text-sm focus-within:border-indigo-500 ${error ? "border-red-300" : "border-slate-300"}`}
      >
        {chips.map((u) => {
          const k = known[u.toLowerCase()];
          return (
            <span
              key={u}
              className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 py-0.5 pr-1 pl-1 text-xs font-medium text-indigo-800 ring-1 ring-indigo-200"
            >
              {k?.picture ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={k.picture} alt="" className="h-5 w-5 rounded-full object-cover" />
              ) : (
                <span className="grid h-5 w-5 place-items-center rounded-full bg-indigo-200 text-[10px] uppercase">{u[0]}</span>
              )}
              @{u}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remove(u);
                }}
                aria-label={`Remove @${u}`}
                className="grid h-4 w-4 place-items-center rounded-full text-indigo-500 hover:bg-indigo-200 hover:text-indigo-900"
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          ref={input}
          id={id}
          value={text}
          disabled={full}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
          placeholder={full ? `Maximum ${max} reached` : chips.length ? "Add another…" : "Search or type a username, then Enter"}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onChange={(e) => {
            const v = e.target.value;
            setError("");
            setOpen(true);
            // A comma or space finishes the current username (also handles pasting "a, b, c").
            if (/[,\s]/.test(v)) {
              const parts = v.split(/[,\s]+/);
              const last = parts.pop() ?? "";
              let next = [...chips];
              for (const p of parts) {
                const u = clean(p);
                if (!u) continue;
                if (!USERNAME.test(u)) {
                  setError(`"${u}" isn't a valid Instagram username.`);
                  continue;
                }
                if (next.length >= max) {
                  setError(`Instagram allows at most ${max} collaborators.`);
                  break;
                }
                if (!next.some((c) => c.toLowerCase() === u.toLowerCase())) next = [...next, u];
              }
              if (next.length !== chips.length) onChange(next.join(", "));
              setText(last);
              return;
            }
            setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault(); // never submit the whole post from here
              const pick = showList && q && options[active] ? options[active].username : text;
              add(pick);
            } else if (e.key === "Backspace" && !text && chips.length) {
              remove(chips[chips.length - 1]);
            } else if (e.key === "ArrowDown" && showList) {
              e.preventDefault();
              setActive((i) => Math.min(options.length - 1, i + 1));
            } else if (e.key === "ArrowUp" && showList) {
              e.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (e.key === "Escape") {
              setOpen(false);
            } else if (e.key === "Tab" && text) {
              add(text);
            }
          }}
          className="min-w-40 flex-1 border-0 bg-transparent px-1 py-0.5 text-sm outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
        />
        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-slate-400">
          {chips.length}/{max}
        </span>
      </div>

      {showList && (
        <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200">
          <ul id={listId} role="listbox" className="max-h-64 overflow-y-auto py-1">
            {options.map((s, i) => (
              <li
                key={s.username}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus in the input
                  add(s.username);
                }}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center gap-3 px-3 py-2 text-sm ${i === active ? "bg-indigo-50" : ""}`}
              >
                {s.picture ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={s.picture} alt="" className="h-8 w-8 rounded-full object-cover" />
                ) : (
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-xs font-medium text-slate-500 uppercase">
                    {s.username[0]}
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-slate-900">@{s.username}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[s.name, s.followers !== undefined ? `${compact.format(s.followers)} followers` : null].filter(Boolean).join(" · ") ||
                      (s.source === "lookup" ? "Add this username" : "")}
                  </span>
                </span>
                <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                  {s.source === "yours" ? "Your account" : s.source === "recent" ? "Used before" : s.name ? "Instagram" : "Enter ↵"}
                </span>
              </li>
            ))}
            {loading && (
              <li className="flex items-center gap-2 px-3 py-2 text-xs text-slate-500">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
                Searching Instagram…
              </li>
            )}
          </ul>
          {results?.note && results.q === q && !loading && (
            <p className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">{results.note}</p>
          )}
        </div>
      )}

      {error ? (
        <p className="mt-1 text-xs text-red-600">{error}</p>
      ) : (
        <p className="mt-1 text-xs text-slate-400">Press Enter or comma to add. Backspace removes the last one.</p>
      )}
    </div>
  );
}
