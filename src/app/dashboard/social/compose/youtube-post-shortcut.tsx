"use client";

import { useState } from "react";

/**
 * YouTube has no API for Community posts, so this is the manual route: copy the post text
 * and open the channel's Posts tab in a new tab, where the user pastes and clicks Post.
 * Attached photos can be downloaded here to add them there.
 */
export function YouTubePostShortcut({
  handle,
  channelId,
  text,
  images,
}: {
  handle: string | null;
  channelId: string;
  text: string;
  images: { url: string; name: string }[];
}) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const url = handle?.startsWith("@") ? `https://www.youtube.com/${handle}/posts` : `https://www.youtube.com/channel/${channelId}/posts`;

  const go = () => {
    // Open first, inside the click, so the browser doesn't block the new tab.
    window.open(url, "_blank", "noopener");
    if (!text.trim()) return setCopied(null);
    navigator.clipboard
      .writeText(text)
      .then(() => setCopied("ok"))
      .catch(() => setCopied("fail"));
  };

  return (
    <div className="mt-2 space-y-1.5 rounded-md bg-red-50/60 p-2 ring-1 ring-red-100">
      <button
        type="button"
        onClick={go}
        className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-500"
      >
        {text.trim() ? "Copy text & open YouTube Posts" : "Open YouTube Posts"} ↗
      </button>
      {copied === "ok" && <p className="text-[11px] text-emerald-700">✓ Text copied. Paste it (Ctrl+V) in the Posts box on YouTube, then click Post.</p>}
      {copied === "fail" && (
        <p className="text-[11px] text-amber-700">Couldn&apos;t copy automatically. Copy your text from the composer and paste it on YouTube.</p>
      )}
      {images.length > 0 && (
        <p className="text-[11px] text-slate-600">
          Add your {images.length > 1 ? "photos" : "photo"} there with <span className="font-medium">Image</span>:{" "}
          {images.map((m, i) => (
            <span key={m.url}>
              {i > 0 && ", "}
              <a href={m.url} download={m.name} className="font-medium text-indigo-600 hover:underline">
                download {images.length > 1 ? i + 1 : ""}
              </a>
            </span>
          ))}
        </p>
      )}
      <p className="text-[11px] text-slate-500">This one is posted by you on YouTube, so it won&apos;t appear in Posts or the calendar here.</p>
    </div>
  );
}
