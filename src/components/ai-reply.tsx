"use client";

import { SparkleIcon, Spinner, useAiAssist } from "@/components/ai";

const TONES = ["friendly", "professional", "witty", "persuasive"] as const;

/**
 * "Suggest reply" control for the inbox and comment threads. Streams a reply into the caller's input.
 * With text already in the input, it improves that draft instead of starting over.
 */
export function AiReplyButton({
  kind,
  thread,
  post,
  draft,
  onText,
  compact,
}: {
  kind: "message" | "comment";
  /** The conversation, oldest first, one "Name: text" per line. "Us" is the business. */
  thread: string;
  post?: string;
  draft: string;
  onText: (t: string) => void;
  compact?: boolean;
}) {
  const ai = useAiAssist();
  const suggest = (tone: string) => ai.run({ task: "reply", kind, thread, post, draft: draft.trim() || undefined, tone }, onText);

  return (
    <div className="flex flex-wrap items-center gap-1">
      {ai.busy ? (
        <button
          type="button"
          onClick={ai.stop}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-50"
        >
          <Spinner className="h-3 w-3" /> Writing… stop
        </button>
      ) : (
        <>
          <button
            type="button"
            onClick={() => suggest("friendly")}
            className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-1 text-[11px] font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100"
            title={draft.trim() ? "Improve your draft with AI" : "Write a reply with AI"}
          >
            <SparkleIcon className="h-3 w-3" /> {draft.trim() ? "Improve reply" : "Suggest reply"}
          </button>
          {!compact &&
            TONES.slice(1).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => suggest(t)}
                className="rounded-md px-1.5 py-1 text-[11px] font-medium capitalize text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                title={`Suggest a ${t} reply`}
              >
                {t}
              </button>
            ))}
        </>
      )}
      {ai.error && <span className="text-[11px] text-red-600">{ai.error}</span>}
    </div>
  );
}
