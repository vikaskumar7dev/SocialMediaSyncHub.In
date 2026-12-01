"use client";

import { useState, type RefObject } from "react";
import { deleteHashtagSet, saveHashtagSet, type HashtagSetDTO } from "@/app/actions/social";

// Social networks don't support rich text, so "bold"/"italic" use Unicode mathematical letters,
// which display styled everywhere. (Screen readers may read them oddly, so use them sparingly.)
const STYLES = {
  bold: { upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec },
  italic: { upper: 0x1d608, lower: 0x1d622, digit: null },
  boldItalic: { upper: 0x1d63c, lower: 0x1d656, digit: null },
  mono: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6 },
} as const;
type Style = keyof typeof STYLES;

function stylize(text: string, style: Style) {
  const s = STYLES[style];
  return Array.from(text)
    .map((ch) => {
      const c = ch.codePointAt(0)!;
      if (c >= 65 && c <= 90) return String.fromCodePoint(s.upper + c - 65);
      if (c >= 97 && c <= 122) return String.fromCodePoint(s.lower + c - 97);
      if (c >= 48 && c <= 57 && s.digit) return String.fromCodePoint(s.digit + c - 48);
      return ch;
    })
    .join("");
}

/** Converts styled letters back to plain ASCII. */
function plain(text: string) {
  return Array.from(text)
    .map((ch) => {
      const c = ch.codePointAt(0)!;
      for (const s of Object.values(STYLES)) {
        if (c >= s.upper && c < s.upper + 26) return String.fromCharCode(65 + c - s.upper);
        if (c >= s.lower && c < s.lower + 26) return String.fromCharCode(97 + c - s.lower);
        if (s.digit && c >= s.digit && c < s.digit + 10) return String.fromCharCode(48 + c - s.digit);
      }
      return ch;
    })
    .join("");
}

const EMOJI = [
  "😀",
  "😂",
  "😍",
  "🥳",
  "😎",
  "🤩",
  "🙏",
  "👏",
  "🔥",
  "✨",
  "💯",
  "❤️",
  "💙",
  "👉",
  "👇",
  "✅",
  "📌",
  "📣",
  "🎉",
  "🚀",
  "💡",
  "📅",
  "📍",
  "📞",
  "🛒",
  "🎁",
  "⭐",
  "🏆",
  "📸",
  "🎬",
];

export function TextTools({
  target,
  value,
  onChange,
  hashtagSets,
  onSetsChange,
}: {
  target: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (v: string) => void;
  hashtagSets: HashtagSetDTO[];
  onSetsChange: (s: HashtagSetDTO[]) => void;
}) {
  const [panel, setPanel] = useState<null | "emoji" | "tags">(null);
  const [newName, setNewName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  /** Replace the current selection (or insert at the cursor) and keep focus. */
  function apply(fn: (selected: string) => string, insertIfEmpty?: string) {
    const el = target.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const replacement = selected ? fn(selected) : (insertIfEmpty ?? "");
    if (!replacement && !selected) return;
    const next = value.slice(0, start) + replacement + value.slice(end);
    onChange(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start, start + replacement.length);
    });
  }

  const insert = (txt: string) => apply(() => txt, txt);

  const currentTags = [...new Set(value.match(/#[\p{L}\p{N}_]+/gu) ?? [])];

  async function saveSet() {
    setMsg(null);
    const res = await saveHashtagSet(newName, currentTags.join(" "));
    if (!res.ok || !res.set) return setMsg(res.message ?? "Couldn't save.");
    onSetsChange([...hashtagSets.filter((h) => h.name !== res.set!.name), res.set].sort((a, b) => a.name.localeCompare(b.name)));
    setNewName("");
    setMsg(`Saved "${res.set.name}".`);
  }

  const btn = "rounded px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900";

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-slate-50 p-1 ring-1 ring-slate-200" role="toolbar" aria-label="Text formatting">
        <button type="button" className={`${btn} font-bold`} title="Bold (select text first)" onClick={() => apply((t) => stylize(plain(t), "bold"))}>
          B
        </button>
        <button type="button" className={`${btn} italic`} title="Italic" onClick={() => apply((t) => stylize(plain(t), "italic"))}>
          I
        </button>
        <button type="button" className={`${btn} font-bold italic`} title="Bold italic" onClick={() => apply((t) => stylize(plain(t), "boldItalic"))}>
          BI
        </button>
        <button type="button" className={`${btn} font-mono`} title="Monospace" onClick={() => apply((t) => stylize(plain(t), "mono"))}>
          M
        </button>
        <button type="button" className={btn} title="Remove styling from selection" onClick={() => apply(plain)}>
          Tx
        </button>
        <span className="mx-1 h-4 w-px bg-slate-300" />
        <button type="button" className={btn} title="Bulleted line" onClick={() => insert("\n• ")}>
          • List
        </button>
        <button type="button" className={btn} title="Divider line" onClick={() => insert("\n━━━━━━━━━━\n")}>
          ― Line
        </button>
        <span className="mx-1 h-4 w-px bg-slate-300" />
        <button
          type="button"
          className={`${btn} ${panel === "emoji" ? "bg-white shadow-sm" : ""}`}
          onClick={() => setPanel(panel === "emoji" ? null : "emoji")}
        >
          😀 Emoji
        </button>
        <button type="button" className={`${btn} ${panel === "tags" ? "bg-white shadow-sm" : ""}`} onClick={() => setPanel(panel === "tags" ? null : "tags")}>
          # Hashtag sets {hashtagSets.length ? `(${hashtagSets.length})` : ""}
        </button>
      </div>

      {panel === "emoji" && (
        <div className="flex flex-wrap gap-1 rounded-lg bg-white p-2 ring-1 ring-slate-200">
          {EMOJI.map((e) => (
            <button key={e} type="button" onClick={() => insert(e)} className="rounded p-1 text-lg hover:bg-slate-100" aria-label={`Insert ${e}`}>
              {e}
            </button>
          ))}
        </div>
      )}

      {panel === "tags" && (
        <div className="space-y-2 rounded-lg bg-white p-3 text-xs ring-1 ring-slate-200">
          {hashtagSets.length === 0 && <p className="text-slate-500">No saved sets yet. Write hashtags in your text, then save them as a set below.</p>}
          <ul className="space-y-1.5">
            {hashtagSets.map((h) => (
              <li key={h.id} className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => insert(`\n\n${h.tags}`)}
                  className="min-w-0 flex-1 rounded px-2 py-1 text-left hover:bg-indigo-50"
                  title="Insert into text"
                >
                  <span className="font-medium text-slate-800">{h.name}</span> <span className="text-slate-500">{h.tags}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${h.name}`}
                  onClick={async () => {
                    if (!window.confirm(`Delete the hashtag set "${h.name}"?`)) return;
                    await deleteHashtagSet(h.id);
                    onSetsChange(hashtagSets.filter((x) => x.id !== h.id));
                  }}
                  className="rounded px-1.5 py-1 text-red-600 hover:bg-red-50"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
            <span className="text-slate-500">
              Save the {currentTags.length} hashtag
              {currentTags.length === 1 ? "" : "s"} in your text as:
            </span>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Set name"
              maxLength={60}
              className="w-36 rounded border border-slate-300 px-2 py-1 outline-none focus:border-indigo-500"
            />
            <button
              type="button"
              disabled={!currentTags.length || !newName.trim()}
              onClick={saveSet}
              className="rounded bg-indigo-600 px-2 py-1 font-medium text-white disabled:opacity-40"
            >
              Save set
            </button>
            {msg && <span className="text-slate-600">{msg}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
