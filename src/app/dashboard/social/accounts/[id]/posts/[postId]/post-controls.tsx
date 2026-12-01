"use client";

import { useActionState, useState } from "react";
import { editPostText } from "@/app/actions/social";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm ring-1 ring-slate-300 hover:bg-slate-50 print:hidden"
    >
      Print / save as PDF
    </button>
  );
}

/** Inline editor for a Facebook Page post's text. */
export function EditTextForm({ accountId, postId, text }: { accountId: string; postId: string; text: string }) {
  const [state, action, pending] = useActionState(editPostText, undefined);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(text);
  const current = state?.ok ? value : text;

  if (!editing) {
    return (
      <div className="group space-y-1">
        <p className="whitespace-pre-wrap text-sm text-slate-800">{pending ? value : current}</p>
        {pending && <p className="text-xs text-slate-500">Saving to Facebook…</p>}
        {!pending && state?.ok && <p className="text-xs text-emerald-700">{state.message}</p>}
        {!pending && state && !state.ok && (
          <p className="text-xs text-red-600">{state.message ?? state.errors?.message?.[0] ?? "Couldn't save."} Your edit wasn&apos;t applied.</p>
        )}
        <button type="button" onClick={() => setEditing(true)} className="text-xs font-medium text-indigo-600 hover:text-indigo-500 print:hidden">
          Edit text
        </button>
      </div>
    );
  }

  return (
    <form action={action} onSubmit={() => setEditing(false)} className="space-y-2">
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="postId" value={postId} />
      <textarea
        name="message"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={5}
        maxLength={63206}
        autoFocus
        className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
      />
      <div className="flex gap-2">
        <button
          disabled={pending || !value.trim() || value.trim() === current.trim()}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {pending ? "Saving…" : "Save to Facebook"}
        </button>
        <button
          type="button"
          onClick={() => {
            setValue(current);
            setEditing(false);
          }}
          className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
