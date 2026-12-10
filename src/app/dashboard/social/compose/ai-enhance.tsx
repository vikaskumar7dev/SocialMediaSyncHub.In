"use client";

import { useState, useTransition } from "react";
import { aiEnhancePost } from "@/app/actions/ai-enhance";
import type { EnhanceResult } from "@/lib/ai-enhance";
import type { Platform, PostType } from "@/lib/meta/rules";
import { PlatformIcon } from "@/components/social";
import { SparkleIcon, Spinner } from "@/components/ai";

const NAME: Record<Platform, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", THREADS: "Threads", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };

/**
 * "AI enhance": looks at the attached media and the user's past performance, then shows per-platform copy,
 * SEO extras and posting times for review. Every part has its own Apply / Copy; nothing is applied by itself.
 */
export function AiEnhance({
  message,
  overrides,
  customize,
  platforms,
  accountIds,
  mediaIds,
  postType,
  onMessage,
  onPlatformText,
  onYouTube,
  onSchedule,
}: {
  message: string;
  overrides: Record<Platform, string>;
  customize: boolean;
  platforms: Platform[];
  accountIds: string[];
  mediaIds: string[];
  postType: PostType;
  onMessage: (text: string) => void;
  onPlatformText: (p: Platform, text: string) => void;
  onYouTube: (v: { title?: string; tags?: string[] }) => void;
  /** Switches to "Schedule" with this time. */
  onSchedule: (iso: string) => void;
}) {
  const [result, setResult] = useState<EnhanceResult | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Platform | null>(null);
  const [done, setDone] = useState<string>("");
  const [pending, start] = useTransition();

  const run = () =>
    start(async () => {
      setError("");
      setDone("");
      const r = await aiEnhancePost({ message, overrides: customize ? overrides : {}, platforms, accountIds, mediaIds, postType });
      if (r.ok) {
        setResult(r.result);
        setTab(r.result.platforms[0]?.platform ?? null);
      } else setError(r.error);
    });

  const flash = (k: string) => {
    setDone(k);
    setTimeout(() => setDone((d) => (d === k ? "" : d)), 1500);
  };
  const copy = async (k: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    flash(k);
  };
  const btn = "rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-violet-50 hover:text-violet-700";

  const disabled = pending || platforms.length === 0 || (!message.trim() && !mediaIds.length);
  const cur = result?.platforms.find((p) => p.platform === tab) ?? result?.platforms[0];

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={run}
        disabled={disabled}
        title={platforms.length === 0 ? "Choose accounts first" : "Analyse the media and your past posts, then suggest copy, SEO and posting times"}
        className="inline-flex items-center gap-1.5 rounded-md bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
      >
        {pending ? <Spinner /> : <SparkleIcon />}
        {pending ? "Analysing media & past posts…" : result ? "AI enhance again" : "AI enhance"}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}

      {result && cur && (
        <section aria-label="AI enhance suggestions" className="space-y-3 rounded-lg bg-gradient-to-b from-violet-50 to-white p-3 ring-1 ring-violet-200">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 text-xs text-slate-600">
              {result.mediaSummary && (
                <p>
                  <span className="font-semibold text-slate-800">Media:</span> {result.mediaSummary}
                </p>
              )}
              {result.language && (
                <p>
                  <span className="font-semibold text-slate-800">Language:</span> {result.language}
                </p>
              )}
            </div>
            <button type="button" onClick={() => setResult(null)} className="text-xs text-slate-400 hover:text-slate-700" aria-label="Close suggestions">
              ✕
            </button>
          </div>

          {result.insights.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-slate-700">
              {result.insights.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}

          {result.platforms.length > 1 && (
            <div className="flex flex-wrap gap-1">
              {result.platforms.map((p) => (
                <button
                  key={p.platform}
                  type="button"
                  onClick={() => setTab(p.platform)}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ring-1 ${cur.platform === p.platform ? "bg-white font-semibold ring-violet-400" : "ring-slate-200 text-slate-600"}`}
                >
                  <PlatformIcon platform={p.platform} className="h-3.5 w-3.5" /> {NAME[p.platform]}
                </button>
              ))}
            </div>
          )}

          <div className="space-y-2 rounded-md bg-white p-2 ring-1 ring-slate-200">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">{NAME[cur.platform]} text</span>
              <span className="flex gap-1">
                <button
                  type="button"
                  className={btn}
                  onClick={() => {
                    onMessage(cur.text);
                    flash(`main:${cur.platform}`);
                  }}
                >
                  {done === `main:${cur.platform}` ? "✓ Applied" : "Use as main message"}
                </button>
                {platforms.length > 1 && (
                  <button
                    type="button"
                    className={btn}
                    onClick={() => {
                      onPlatformText(cur.platform, cur.text);
                      flash(`own:${cur.platform}`);
                    }}
                  >
                    {done === `own:${cur.platform}` ? "✓ Applied" : `Use for ${NAME[cur.platform]} only`}
                  </button>
                )}
                <button type="button" className={btn} onClick={() => copy(`t:${cur.platform}`, cur.text)}>
                  {done === `t:${cur.platform}` ? "✓ Copied" : "Copy"}
                </button>
              </span>
            </div>
            {(
              [
                ["Hook", cur.hook],
                ["Body", cur.body],
                ["Call to action", cur.cta],
              ] as const
            ).map(([l, v]) =>
              v ? (
                <div key={l} className="flex items-start justify-between gap-2 text-sm">
                  <p className="whitespace-pre-wrap break-words text-slate-800">
                    <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">{l}</span>
                    {v}
                  </p>
                  <Actions text={v} />
                </div>
              ) : null,
            )}
            {cur.hashtags.length > 0 && (
              <div className="flex items-start justify-between gap-2 text-sm">
                <p className="break-words text-indigo-700">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">Hashtags ({cur.hashtags.length})</span>
                  {cur.hashtags.join(" ")}
                </p>
                <Actions
                  text={cur.hashtags.join(" ")}
                  applyLabel="Add"
                  apply={() => {
                    const base = customize && overrides[cur.platform]?.trim() ? overrides[cur.platform] : message;
                    const have = new Set((base.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase()));
                    const add = cur.hashtags.filter((h) => !have.has(h.toLowerCase()));
                    const next = add.length ? `${base.trimEnd()}\n\n${add.join(" ")}` : base;
                    if (customize && overrides[cur.platform]?.trim()) onPlatformText(cur.platform, next);
                    else onMessage(next);
                  }}
                />
              </div>
            )}
            {cur.keywords.length > 0 && (
              <div className="flex items-start justify-between gap-2 text-sm">
                <p className="break-words text-slate-600">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">Keywords</span>
                  {cur.keywords.join(", ")}
                </p>
                <Actions text={cur.keywords.join(", ")} />
              </div>
            )}
          </div>

          {cur.platform === "YOUTUBE" && result.youtube && (
            <div className="space-y-2 rounded-md bg-white p-2 ring-1 ring-red-100">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <PlatformIcon platform="YOUTUBE" className="h-3.5 w-3.5" /> YouTube SEO
              </p>
              <div className="flex items-start justify-between gap-2 text-sm">
                <p className="break-words text-slate-800">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">Title ({result.youtube.title.length}/100)</span>
                  {result.youtube.title}
                </p>
                <Actions text={result.youtube.title} apply={() => onYouTube({ title: result.youtube!.title })} />
              </div>
              <div className="flex items-start justify-between gap-2 text-sm">
                <p className="line-clamp-6 whitespace-pre-wrap break-words text-slate-700">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">Description</span>
                  {result.youtube.description}
                </p>
                <Actions
                  text={result.youtube.description}
                  applyLabel={platforms.length > 1 ? "Use for YouTube" : "Apply"}
                  apply={() => (platforms.length > 1 ? onPlatformText("YOUTUBE", result.youtube!.description) : onMessage(result.youtube!.description))}
                />
              </div>
              <div className="flex items-start justify-between gap-2 text-sm">
                <p className="break-words text-slate-600">
                  <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">
                    Tags ({result.youtube.tags.join(",").length}/500)
                  </span>
                  {result.youtube.tags.join(", ")}
                </p>
                <Actions text={result.youtube.tags.join(", ")} apply={() => onYouTube({ tags: result.youtube!.tags })} />
              </div>
              {result.youtube.hashtags.length > 0 && (
                <div className="flex items-start justify-between gap-2 text-sm">
                  <p className="break-words text-indigo-700">
                    <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-violet-600">Hashtags</span>
                    {result.youtube.hashtags.join(" ")}
                  </p>
                  <Actions text={result.youtube.hashtags.join(" ")} />
                </div>
              )}
            </div>
          )}

          {cur.times.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-slate-800">
                Best times for {NAME[cur.platform]}{" "}
                <span className="font-normal text-slate-500">({cur.timesFromData ? "from your past engagement" : "typical for India; not enough data yet"})</span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {cur.times.map((t) => (
                  <button
                    key={t.iso}
                    type="button"
                    title={`${t.reason} Click to schedule at this time.`}
                    onClick={() => {
                      onSchedule(t.iso);
                      flash(`time:${t.iso}`);
                    }}
                    className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-indigo-50 hover:ring-indigo-300"
                  >
                    {done === `time:${t.iso}` ? "✓ Scheduled" : t.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(result.notes.length > 0 || result.model) && (
            <details className="text-[11px] text-slate-500">
              <summary className="cursor-pointer">Notes</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {result.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
                {result.model && <li>{result.model}</li>}
              </ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}

const BTN = "rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-violet-50 hover:text-violet-700";

/** Apply / Copy buttons for one suggestion, each with its own short "✓" confirmation. */
function Actions({ text, apply, applyLabel = "Apply" }: { text: string; apply?: () => void; applyLabel?: string }) {
  const [done, setDone] = useState<"" | "a" | "c">("");
  const flash = (k: "a" | "c") => {
    setDone(k);
    setTimeout(() => setDone(""), 1500);
  };
  return (
    <span className="flex shrink-0 gap-1">
      {apply && (
        <button
          type="button"
          className={BTN}
          onClick={() => {
            apply();
            flash("a");
          }}
        >
          {done === "a" ? "✓ Applied" : applyLabel}
        </button>
      )}
      <button
        type="button"
        className={BTN}
        onClick={async () => {
          await navigator.clipboard.writeText(text).catch(() => undefined);
          flash("c");
        }}
      >
        {done === "c" ? "✓ Copied" : "Copy"}
      </button>
    </span>
  );
}
