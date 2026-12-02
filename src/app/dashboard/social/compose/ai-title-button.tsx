"use client";

import { SparkleIcon, Spinner, useAiAssist } from "@/components/ai";

/** "Suggest title" for YouTube: writes a title from the description, streaming into the title field. */
export function AiTitleButton({ description, onTitle }: { description: string; onTitle: (t: string) => void }) {
  const ai = useAiAssist();
  const fit = (t: string) =>
    t
      .split("\n")[0]
      .replace(/^title:\s*/i, "")
      .slice(0, 100);
  return (
    <span className="flex items-center gap-1.5">
      {ai.error && (
        <span className="max-w-48 truncate text-[11px] text-red-600" title={ai.error}>
          {ai.error}
        </span>
      )}
      <button
        type="button"
        disabled={!description.trim() || ai.busy}
        onClick={async () => {
          const t = await ai.run({ task: "yt-title", text: description }, (s) => onTitle(fit(s)));
          if (t) onTitle(fit(t).trim());
        }}
        title={description.trim() ? "Suggest a title from the description" : "Write the description (message) first"}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-40"
      >
        {ai.busy ? <Spinner className="h-3 w-3" /> : <SparkleIcon className="h-3 w-3" />} Suggest
      </button>
    </span>
  );
}
