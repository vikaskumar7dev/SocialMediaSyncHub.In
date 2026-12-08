"use client";

import { useActionState, useTransition } from "react";
import { removeYoutubeCookiesAction, saveYoutubeCookiesAction } from "@/app/actions/clips";

type Info = { hint: string; lastError: string | null } | null;

/** Upload a YouTube cookies.txt so yt-dlp downloads signed in (gets past "confirm you're not a bot"). */
export function YoutubeCookies({ info, proxy }: { info: Info; proxy: boolean }) {
  const [state, action, saving] = useActionState(saveYoutubeCookiesAction, undefined);
  const [removing, startRemove] = useTransition();

  return (
    <details className="group rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200" open={!info || !!info.lastError}>
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-900">
        ▶️ YouTube sign-in
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            info?.lastError ? "bg-amber-100 text-amber-800" : info ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
          }`}
        >
          {info?.lastError ? "Needs fresh cookies" : info ? `Connected · ${info.hint}` : "Not set"}
        </span>
        {proxy && <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">Proxy on</span>}
        <span className="ml-auto text-[11px] font-normal text-slate-400 group-open:hidden">Show</span>
      </summary>

      <div className="mt-3 space-y-2 text-[12px] text-slate-600">
        <p>
          YouTube blocks downloads from cloud servers unless they&apos;re signed in. Save your YouTube cookies here and YouTube links will download as you.
        </p>
        <ol className="list-decimal space-y-0.5 pl-5 text-[11px] text-slate-500">
          <li>Open a private/incognito window and sign in to youtube.com (a spare Google account is safest).</li>
          <li>Export cookies with a &quot;Get cookies.txt LOCALLY&quot; style browser extension (Netscape format), then close the window.</li>
          <li>Upload the file below. Only youtube.com / google.com cookies are kept, encrypted.</li>
        </ol>
        {info?.lastError && <p className="text-[11px] text-amber-700">{info.lastError}</p>}
        <form action={action} className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            name="file"
            accept=".txt,text/plain"
            required
            className="min-w-0 flex-1 text-[12px] file:mr-2 file:rounded-md file:border-0 file:bg-slate-100 file:px-2 file:py-1 file:text-[12px]"
          />
          <button disabled={saving} className="rounded-md bg-indigo-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">
            {saving ? "Saving…" : info ? "Replace" : "Save cookies"}
          </button>
          {info && (
            <button
              type="button"
              disabled={removing}
              onClick={() => startRemove(() => removeYoutubeCookiesAction())}
              className="rounded-md px-2 py-1 text-[12px] font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              {removing ? "Removing…" : "Remove"}
            </button>
          )}
        </form>
        {state?.message && <p className={`text-[11px] ${state.ok ? "text-emerald-700" : "text-red-600"}`}>{state.message}</p>}
      </div>
    </details>
  );
}
