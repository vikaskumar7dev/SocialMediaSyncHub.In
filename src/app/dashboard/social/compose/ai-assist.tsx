"use client";

import { useState } from "react";
import { SparkleIcon, Spinner, useAiAssist } from "@/components/ai";

type Platform = "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
const NAME: Record<Platform, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", THREADS: "Threads", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };
const TONES = ["professional", "friendly", "witty", "persuasive", "urgent", "inspirational"] as const;

type Kind = "text" | "hashtags" | "ideas" | "adapt";
type Result = { kind: Kind; text: string; platform?: Platform; label: string };

/**
 * AI writing assistant for the composer: write from a brief, rewrite (improve/shorter/longer/fix/tone/emojis),
 * hashtags, per-platform versions and a week of post ideas. Results stream into a preview first; nothing
 * changes in the post until you click Replace / Insert / Use.
 */
export function AiAssist({
  message,
  onMessage,
  platforms,
  onPlatformText,
}: {
  message: string;
  onMessage: (v: string) => void;
  platforms: Platform[];
  /** Puts text into a platform's custom text box (turns on "Customize the text for each platform"). */
  onPlatformText: (p: Platform, text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [brief, setBrief] = useState("");
  const [tone, setTone] = useState<string>("");
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);
  const ai = useAiAssist();

  const hasText = message.trim().length > 0;

  async function go(body: Record<string, unknown>, kind: Kind, label: string, platform?: Platform) {
    setCopied(false);
    setResult({ kind, text: "", platform, label });
    const text = await ai.run({ platforms, ...body }, (soFar) => setResult({ kind, text: soFar, platform, label }));
    if (text === null) setResult((r) => (r && r.text ? r : null));
  }

  const write = (b = brief) => b.trim() && go({ task: "write", brief: b, tone: tone || undefined }, "text", "New post");
  const rewrite = (mode: string, label: string, t?: string) => go({ task: "rewrite", text: message, mode, tone: t }, "text", label);

  function apply(how: "replace" | "insert") {
    if (!result?.text) return;
    if (result.kind === "adapt" && result.platform) onPlatformText(result.platform, result.text.trim());
    else if (result.kind === "hashtags") onMessage(`${message.trimEnd()}\n\n${result.text.trim()}`);
    else onMessage(how === "replace" || !hasText ? result.text.trim() : `${message.trimEnd()}\n\n${result.text.trim()}`);
    setResult(null);
  }

  const chip =
    "inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-violet-50 hover:text-violet-700 hover:ring-violet-200 disabled:pointer-events-none disabled:opacity-40";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-md bg-gradient-to-r from-violet-600 to-indigo-600 px-2.5 py-1 text-xs font-semibold text-white shadow-sm hover:from-violet-500 hover:to-indigo-500"
      >
        <SparkleIcon /> AI assist
      </button>
    );
  }

  const ideas =
    result?.kind === "ideas"
      ? result.text
          .split("\n")
          .map((l) => l.trim())
          .filter((l) => /^\d+[.)]/.test(l))
      : [];

  return (
    <div className="space-y-2 rounded-lg bg-gradient-to-br from-violet-50 to-indigo-50 p-2.5 ring-1 ring-violet-200">
      <div className="flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-800">
          <SparkleIcon /> AI assist
        </p>
        <button
          type="button"
          onClick={() => {
            ai.stop();
            setOpen(false);
          }}
          className="rounded px-1.5 text-xs text-slate-500 hover:bg-white hover:text-slate-800"
          aria-label="Close AI assist"
        >
          ✕
        </button>
      </div>

      {/* Write from a brief */}
      <div className="flex flex-wrap gap-1.5">
        <input
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              write();
            }
          }}
          maxLength={2000}
          placeholder="What's the post about? e.g. 20% off all cakes this weekend, order on WhatsApp"
          className="min-w-0 flex-1 basis-60 rounded-md border border-violet-200 bg-white px-2.5 py-1.5 text-[13px] outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20"
        />
        <select
          value={tone}
          onChange={(e) => setTone(e.target.value)}
          aria-label="Tone"
          className="rounded-md border border-violet-200 bg-white px-1.5 py-1.5 text-xs capitalize text-slate-700 outline-none focus:border-violet-500"
        >
          <option value="">Any tone</option>
          {TONES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!brief.trim() || ai.busy}
          onClick={() => write()}
          className="rounded-md bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
        >
          Write post
        </button>
        <button
          type="button"
          disabled={!brief.trim() || ai.busy}
          onClick={() => go({ task: "ideas", brief }, "ideas", "Post ideas for the week")}
          className={chip}
          title="7 post ideas for this topic"
        >
          💡 Ideas
        </button>
      </div>

      {/* Edit the current text */}
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-0.5 text-[11px] text-slate-500">{hasText ? "Your text:" : "Write some text to edit it with AI"}</span>
        <button type="button" className={chip} disabled={!hasText || ai.busy} onClick={() => rewrite("improve", "Improved")}>
          ✨ Improve
        </button>
        <button type="button" className={chip} disabled={!hasText || ai.busy} onClick={() => rewrite("shorter", "Shorter")}>
          Shorter
        </button>
        <button type="button" className={chip} disabled={!hasText || ai.busy} onClick={() => rewrite("longer", "Longer")}>
          Longer
        </button>
        <button type="button" className={chip} disabled={!hasText || ai.busy} onClick={() => rewrite("fix", "Grammar fixed")}>
          Fix grammar
        </button>
        <button type="button" className={chip} disabled={!hasText || ai.busy} onClick={() => rewrite("emojis", "With emojis")}>
          😀 Emojis
        </button>
        <button
          type="button"
          className={chip}
          disabled={!hasText || ai.busy}
          onClick={() => go({ task: "hashtags", text: message }, "hashtags", "Suggested hashtags")}
        >
          # Hashtags
        </button>
        <select
          value=""
          disabled={!hasText || ai.busy}
          onChange={(e) => e.target.value && rewrite("tone", `${e.target.value[0].toUpperCase()}${e.target.value.slice(1)} tone`, e.target.value)}
          aria-label="Change tone"
          className="rounded-md bg-white px-1.5 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200 outline-none disabled:opacity-40"
        >
          <option value="">Tone…</option>
          {TONES.map((t) => (
            <option key={t} value={t} className="capitalize">
              {t}
            </option>
          ))}
        </select>
        {platforms.length > 1 &&
          platforms.map((p) => (
            <button
              key={p}
              type="button"
              className={chip}
              disabled={!hasText || ai.busy}
              onClick={() => go({ task: "adapt", text: message, platform: p }, "adapt", `${NAME[p]} version`, p)}
              title={`Write a version tailored to ${NAME[p]}`}
            >
              For {NAME[p]}
            </button>
          ))}
      </div>

      {ai.error && <p className="text-xs text-red-600">{ai.error}</p>}

      {result && (
        <div className="rounded-md bg-white p-2.5 ring-1 ring-violet-200">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-violet-700">
              {ai.busy && <Spinner className="h-3 w-3" />} {result.label}
            </p>
            {ai.busy && (
              <button type="button" onClick={ai.stop} className="text-[11px] font-medium text-slate-500 hover:text-slate-800">
                Stop
              </button>
            )}
          </div>

          {result.kind === "ideas" && ideas.length > 0 ? (
            <ul className="space-y-0.5">
              {ideas.map((idea) => (
                <li key={idea}>
                  <button
                    type="button"
                    disabled={ai.busy}
                    onClick={() => {
                      const b = idea.replace(/^\d+[.)]\s*/, "").replace(/\*\*/g, "");
                      setBrief(b);
                      write(b);
                    }}
                    className="w-full rounded px-1.5 py-1 text-left text-[13px] text-slate-700 hover:bg-violet-50 disabled:opacity-60"
                    title="Write this post"
                  >
                    {idea.replace(/\*\*/g, "")} <span className="text-[11px] font-medium text-violet-600">→ write</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-[13px] text-slate-800">
              {result.text || <span className="text-slate-400">Writing…</span>}
            </p>
          )}

          {!ai.busy && result.text && result.kind !== "ideas" && (
            <div className="mt-2 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
              {result.kind === "adapt" ? (
                <button
                  type="button"
                  onClick={() => apply("replace")}
                  className="rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-500"
                >
                  Use as {result.platform ? NAME[result.platform] : ""} text
                </button>
              ) : result.kind === "hashtags" ? (
                <button
                  type="button"
                  onClick={() => apply("insert")}
                  className="rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-500"
                >
                  Add to post
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => apply("replace")}
                    className="rounded-md bg-violet-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-violet-500"
                  >
                    {hasText ? "Replace text" : "Use this"}
                  </button>
                  {hasText && (
                    <button type="button" onClick={() => apply("insert")} className={chip}>
                      Add below
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(result.text).then(() => setCopied(true));
                }}
                className={chip}
              >
                {copied ? "Copied ✓" : "Copy"}
              </button>
              <button type="button" onClick={() => setResult(null)} className="ml-auto text-xs text-slate-500 hover:text-slate-800">
                Discard
              </button>
            </div>
          )}
        </div>
      )}
      <p className="text-[10px] text-slate-400">AI can make mistakes. Check facts, prices and dates before publishing.</p>
    </div>
  );
}
