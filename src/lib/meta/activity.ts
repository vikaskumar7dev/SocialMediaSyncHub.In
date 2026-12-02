import "server-only";
import { prisma } from "@/lib/db";

export const ACTIONS = {
  CONNECT: "meta.connect",
  DISCONNECT: "meta.disconnect",
  SYNC: "account.sync",
  ACCOUNT_REMOVE: "account.remove",
  POST_PUBLISH: "post.publish",
  POST_SCHEDULE: "post.schedule",
  POST_CANCEL: "post.cancel",
  POST_DELETE: "post.delete",
  COMMENT_REPLY: "comment.reply",
  COMMENT_HIDE: "comment.hide",
  COMMENT_UNHIDE: "comment.unhide",
  COMMENT_DELETE: "comment.delete",
  POST_REMOVED_EXTERNAL: "post.removed_external",
  POSTS_SYNC: "posts.sync",
  MEDIA_UPLOAD: "media.upload",
  MEDIA_DELETE: "media.delete",
  POST_EDIT: "post.edit",
  COMMENTS_ON: "comments.enable",
  COMMENTS_OFF: "comments.disable",
  RESCHEDULE: "post.reschedule",
  INBOX_REPLY: "inbox.reply",
  WHATSAPP_SEND: "whatsapp.send",
  THREADS_CONNECT: "threads.connect",
  GOOGLE_CONNECT: "google.connect",
  INSTAGRAM_CONNECT: "instagram.connect",
  LINKEDIN_CONNECT: "linkedin.connect",
} as const;

export const ACTION_LABELS: Record<string, string> = {
  [ACTIONS.CONNECT]: "Connected Meta account",
  [ACTIONS.DISCONNECT]: "Disconnected Meta account",
  [ACTIONS.SYNC]: "Synced account",
  [ACTIONS.ACCOUNT_REMOVE]: "Removed account",
  [ACTIONS.POST_PUBLISH]: "Published post",
  [ACTIONS.POST_SCHEDULE]: "Scheduled post",
  [ACTIONS.POST_CANCEL]: "Cancelled scheduled post",
  [ACTIONS.POST_DELETE]: "Deleted post",
  [ACTIONS.COMMENT_REPLY]: "Replied to comment",
  [ACTIONS.COMMENT_HIDE]: "Hid comment",
  [ACTIONS.COMMENT_UNHIDE]: "Unhid comment",
  [ACTIONS.COMMENT_DELETE]: "Deleted comment",
  [ACTIONS.POST_REMOVED_EXTERNAL]: "Post was deleted outside SocialMediaSyncHub",
  [ACTIONS.POSTS_SYNC]: "Checked published posts",
  [ACTIONS.MEDIA_UPLOAD]: "Uploaded media",
  [ACTIONS.MEDIA_DELETE]: "Deleted media",
  [ACTIONS.POST_EDIT]: "Edited post text",
  [ACTIONS.COMMENTS_ON]: "Turned comments on",
  [ACTIONS.COMMENTS_OFF]: "Turned comments off",
  [ACTIONS.RESCHEDULE]: "Rescheduled post",
  [ACTIONS.INBOX_REPLY]: "Replied to a message",
  [ACTIONS.WHATSAPP_SEND]: "Sent WhatsApp message",
  [ACTIONS.THREADS_CONNECT]: "Connected Threads",
  [ACTIONS.GOOGLE_CONNECT]: "Connected YouTube",
  [ACTIONS.INSTAGRAM_CONNECT]: "Connected Instagram (Instagram Login)",
  [ACTIONS.LINKEDIN_CONNECT]: "Connected LinkedIn",
};

export async function logActivity(input: { userId: string; action: string; accountId?: string | null; detail?: string | null; success?: boolean }) {
  try {
    await prisma.activityLog.create({
      data: {
        userId: input.userId,
        action: input.action,
        accountId: input.accountId ?? null,
        detail: input.detail?.slice(0, 2000) ?? null,
        success: input.success ?? true,
      },
    });
  } catch (e) {
    console.error("[activity] failed to log", e);
  }
}
