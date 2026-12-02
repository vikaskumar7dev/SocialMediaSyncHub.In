"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendInboxReply } from "@/app/actions/social";
import { AiReplyButton } from "@/components/ai-reply";

export function ReplyBox({
  accountId,
  recipientId,
  conversationId,
  thread,
}: {
  accountId: string;
  recipientId: string;
  conversationId: string;
  /** Recent messages for AI reply suggestions, oldest first ("Us: …" / "Name: …"). */
  thread?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState("");
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  function send(form: HTMLFormElement) {
    const fd = new FormData(form);
    setResult(null);
    startTransition(async () => {
      const res = await sendInboxReply(undefined, fd);
      if (res?.ok) {
        setText(""); // only clear once it was actually sent
        router.refresh();
      }
      setResult({
        ok: !!res?.ok,
        message: res?.message ?? res?.errors?.message?.[0] ?? "",
      });
    });
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) send(e.currentTarget);
      }}
      className="space-y-1 border-t border-slate-100 p-3"
    >
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="recipientId" value={recipientId} />
      <input type="hidden" name="conversationId" value={conversationId} />
      {thread && <AiReplyButton kind="message" thread={thread} draft={text} onText={setText} />}
      <div className="flex gap-2">
        <textarea
          name="message"
          rows={2}
          maxLength={2000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (text.trim() && !pending) send(e.currentTarget.form!);
            }
          }}
          placeholder="Write a reply… (Enter to send, Shift+Enter for a new line)"
          className="flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
        />
        <button
          disabled={pending || !text.trim()}
          className="self-end rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {pending ? "Sending…" : "Send"}
        </button>
      </div>
      {result?.message && <p className={`text-xs ${result.ok ? "text-emerald-700" : "text-red-600"}`}>{result.message}</p>}
    </form>
  );
}
