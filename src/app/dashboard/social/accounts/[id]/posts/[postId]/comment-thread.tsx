"use client";

import { useActionState, useState } from "react";
import { moderateComment } from "@/app/actions/social";
import type { CommentItem } from "@/lib/meta/content";
import { AiReplyButton } from "@/components/ai-reply";

const dt = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});

export function CommentThread({
  comment,
  accountId,
  postId,
  depth = 0,
  postText,
}: {
  comment: CommentItem;
  accountId: string;
  postId: string;
  depth?: number;
  /** The post's caption, for AI reply suggestions. */
  postText?: string;
}) {
  const [state, action, pending] = useActionState(moderateComment, undefined);
  const [replying, setReplying] = useState(false);
  const [draft, setDraft] = useState("");
  const thread = [comment, ...comment.replies].map((c) => `${c.author}: ${c.text}`).join("\n");

  const hidden = (op: string) => (
    <>
      <input type="hidden" name="accountId" value={accountId} />
      <input type="hidden" name="postId" value={postId} />
      <input type="hidden" name="commentId" value={comment.id} />
      <input type="hidden" name="op" value={op} />
    </>
  );

  return (
    <div className={depth ? "mt-3 border-l-2 border-slate-100 pl-4" : ""}>
      <div className={`flex items-start justify-between gap-3 ${comment.hidden ? "opacity-60" : ""}`}>
        <div className="min-w-0">
          <p className="text-sm">
            <span className="font-medium text-slate-900">{comment.author}</span>{" "}
            <span className="text-xs text-slate-400">{dt.format(new Date(comment.createdAt))}</span>
            {comment.hidden && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">Hidden</span>}
          </p>
          <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-700">{comment.text}</p>
          {comment.likes > 0 && <p className="mt-0.5 text-xs text-slate-400">{comment.likes} likes</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {depth === 0 && (
            <button type="button" onClick={() => setReplying((r) => !r)} className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100">
              Reply
            </button>
          )}
          {comment.canHide && (
            <form action={action}>
              {hidden(comment.hidden ? "unhide" : "hide")}
              <button disabled={pending} className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100">
                {comment.hidden ? "Unhide" : "Hide"}
              </button>
            </form>
          )}
          {comment.canDelete && (
            <form
              action={action}
              onSubmit={(e) => {
                if (!window.confirm("Delete this comment? This cannot be undone.")) e.preventDefault();
              }}
            >
              {hidden("delete")}
              <button disabled={pending} className="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50">
                Delete
              </button>
            </form>
          )}
        </div>
      </div>

      {state?.message && <p className={`mt-1 text-xs ${state.ok ? "text-emerald-700" : "text-red-600"}`}>{state.message}</p>}

      {replying && (
        <form
          action={action}
          className="mt-2 space-y-1"
          onSubmit={() =>
            setTimeout(() => {
              setReplying(false);
              setDraft("");
            }, 0)
          }
        >
          {hidden("reply")}
          <AiReplyButton kind="comment" thread={thread} post={postText} draft={draft} onText={setDraft} />
          <div className="flex gap-2">
            <textarea
              name="message"
              autoFocus
              required
              rows={Math.min(4, Math.max(1, Math.ceil(draft.length / 70)))}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (draft.trim()) e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={`Reply to ${comment.author}…`}
              className="flex-1 resize-none rounded-lg border border-slate-300 px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
            <button disabled={pending} className="self-end rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-60">
              {pending ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      )}

      {comment.replies.map((r) => (
        <CommentThread key={r.id} comment={r} accountId={accountId} postId={postId} depth={depth + 1} />
      ))}
    </div>
  );
}
