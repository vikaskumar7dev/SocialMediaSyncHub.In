"use server";

import { z } from "zod";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { decrypt } from "@/lib/crypto";
import type { FormState } from "@/lib/definitions";
import { getOwnedAccount, importAccounts, recordAccountError } from "@/lib/meta/accounts";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import * as content from "@/lib/meta/content";
import { errorMessage, graph } from "@/lib/meta/graph";
import { checkPublishedPosts, publishPost } from "@/lib/meta/publish";
import { editFacebookPostText, setInstagramComments } from "@/lib/meta/post-report";
import { sendReply } from "@/lib/meta/inbox";
import { invalidateInbox } from "@/lib/inbox-unified";
import { listWhatsApp, sendTemplate, userFacebookToken } from "@/lib/meta/whatsapp";
import { CAROUSEL_MAX, skipReason, validateForPlatform, validateSchedule, type MediaInfo, type PostOptions } from "@/lib/meta/rules";
import type { Prisma } from "@/generated/prisma/client";

/** Multi-line text field (keeps inner newlines, normalises CRLF). */
const text = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
};

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};

// ─── Accounts ────────────────────────────────────────────────────────────

export async function syncAllAccounts(): Promise<void> {
  const user = await requireUser();
  const connections = await prisma.metaConnection.findMany({ where: { userId: user.id, kind: "FACEBOOK" } });
  for (const c of connections) {
    try {
      const r = await importAccounts(user.id, c.id, decrypt(c.userTokenEnc));
      await logActivity({ userId: user.id, action: ACTIONS.SYNC, detail: `${c.fbUserName}: ${r.facebook} page(s), ${r.instagram} Instagram` });
    } catch (e) {
      await prisma.socialAccount.updateMany({
        where: { connectionId: c.id },
        data: { status: "EXPIRED", lastError: errorMessage(e) },
      });
      await logActivity({ userId: user.id, action: ACTIONS.SYNC, detail: errorMessage(e), success: false });
    }
  }
  await checkPublishedPosts({ userId: user.id, limit: 200 });
  revalidatePath("/dashboard", "layout");
}

/** Verify every published post still exists on Facebook/Instagram. */
export async function syncPublishedPosts(): Promise<void> {
  const user = await requireUser();
  const r = await checkPublishedPosts({ userId: user.id, limit: 300 });
  await logActivity({
    userId: user.id,
    action: ACTIONS.POSTS_SYNC,
    detail: `${r.checked} checked, ${r.removed} deleted outside the app${r.failed ? `, ${r.failed} couldn't be checked` : ""}`,
    success: r.failed === 0,
  });
  revalidatePath("/dashboard", "layout");
}

export async function syncAccount(formData: FormData) {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  if (!acc) return;
  try {
    const p = await content.fetchProfile(acc);
    await prisma.socialAccount.update({
      where: { id: acc.id },
      data: { ...p, status: "ACTIVE", lastError: null, lastSyncedAt: new Date() },
    });
    const r = await checkPublishedPosts({ userId: user.id, accountId: acc.id, limit: 200 });
    await logActivity({
      userId: user.id,
      accountId: acc.id,
      action: ACTIONS.SYNC,
      detail: `${acc.name}: ${r.checked} post(s) checked${r.removed ? `, ${r.removed} deleted outside the app` : ""}`,
    });
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.SYNC, detail: errorMessage(e), success: false });
  }
  revalidatePath("/dashboard", "layout");
}

export async function removeAccount(formData: FormData) {
  const user = await requireUser();
  const id = s(formData, "accountId");
  const acc = await prisma.socialAccount.findFirst({ where: { id, userId: user.id } });
  if (!acc) return;
  await logActivity({ userId: user.id, action: ACTIONS.ACCOUNT_REMOVE, detail: `${acc.platform} · ${acc.name}` });
  await prisma.socialAccount.delete({ where: { id: acc.id } });
  revalidatePath("/dashboard", "layout");
}

export async function disconnectMeta(formData: FormData) {
  const user = await requireUser();
  const conn = await prisma.metaConnection.findFirst({ where: { id: s(formData, "connectionId"), userId: user.id } });
  if (!conn) return;
  // Revoke the app's access on Facebook too (best effort). Only Facebook logins: other providers' tokens must never be sent to Meta.
  if (conn.kind === "FACEBOOK") await graph.del("me/permissions", decrypt(conn.userTokenEnc)).catch(() => {});
  await prisma.metaConnection.delete({ where: { id: conn.id } });
  await logActivity({ userId: user.id, action: ACTIONS.DISCONNECT, detail: conn.fbUserName });
  revalidatePath("/dashboard", "layout");
}

// ─── Posts ───────────────────────────────────────────────────────────────

const httpUrl = (msg: string) =>
  z.union([
    z.literal(""),
    z
      .string()
      .max(2000, "URL is too long")
      .url(msg)
      .refine((u) => /^https?:\/\//i.test(u), "Only http(s) links are allowed"),
  ]);

const ComposeSchema = z
  .object({
    accountIds: z.array(z.string().min(1)).min(1, "Choose at least one account").max(25, "Choose at most 25 accounts"),
    message: z.string().max(63206, "Text is too long"),
    link: httpUrl("Enter a valid URL"),
    imageUrl: httpUrl("Enter a valid image URL").refine((u) => !u || /^https:\/\//i.test(u), "Image URLs must use https"),
    mediaIds: z.array(z.string().max(64)).max(CAROUSEL_MAX, `Attach at most ${CAROUSEL_MAX} items`),
    mode: z.enum(["now", "schedule", "draft"]),
    scheduledAt: z.string(),
    postType: z.enum(["FEED", "REEL", "STORY"]),
    overrides: z.object({
      FACEBOOK: z.string().max(63206),
      INSTAGRAM: z.string().max(2200, "Instagram caption is too long"),
      THREADS: z.string().max(500, "Threads text can be at most 500 characters"),
      YOUTUBE: z.string().max(5000, "YouTube description is too long"),
      LINKEDIN: z.string().max(3000, "LinkedIn text can be at most 3,000 characters"),
    }),
    ytTitle: z.string().max(100, "YouTube title can be at most 100 characters"),
    ytPrivacy: z.enum(["public", "unlisted", "private"]),
    ytMadeForKids: z.boolean(),
    ytTags: z.array(z.string().max(100)).max(50, "Too many YouTube tags"),
    ytCategoryId: z.string().regex(/^\d{1,3}$/, "Choose a YouTube category"),
    altText: z.string().max(1000, "Alt text can be at most 1,000 characters"),
    firstComment: z.string().max(2200, "First comment can be at most 2,200 characters"),
    collaborators: z.array(z.string().regex(/^[A-Za-z0-9._]{1,30}$/, "Collaborators must be Instagram usernames")).max(3, "At most 3 collaborators"),
    shareToFeed: z.boolean(),
    thumbOffsetSec: z.number().min(0).max(3600).optional(),
    audioName: z.string().max(100, "Audio name is too long"),
    autoStory: z.boolean(),
  })
  .superRefine((d, ctx) => {
    const anyText = d.message.trim() || Object.values(d.overrides).some((t) => t.trim());
    if (!anyText && !d.mediaIds.length && !d.imageUrl && !d.link) {
      ctx.addIssue({ code: "custom", path: ["message"], message: "Write something or attach media" });
    }
    if (d.mediaIds.length && d.imageUrl) {
      ctx.addIssue({ code: "custom", path: ["imageUrl"], message: "Use either an uploaded file or an image URL, not both" });
    }
    if (d.mode === "schedule") {
      const problem = validateSchedule(d.scheduledAt);
      if (problem) ctx.addIssue({ code: "custom", path: ["scheduledAt"], message: problem });
    }
  });

export async function createPost(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const raw = {
    accountIds: [...new Set(formData.getAll("accountIds").map(String))],
    message: typeof formData.get("message") === "string" ? String(formData.get("message")).replace(/\r\n/g, "\n").trim() : "",
    link: s(formData, "link"),
    imageUrl: s(formData, "imageUrl"),
    mediaIds: formData.getAll("mediaIds").map(String).filter(Boolean),
    mode: s(formData, "mode") || "now",
    scheduledAt: s(formData, "scheduledAt"),
    postType: s(formData, "postType") || "FEED",
    overrides: {
      FACEBOOK: text(formData, "message_FACEBOOK"),
      INSTAGRAM: text(formData, "message_INSTAGRAM"),
      THREADS: text(formData, "message_THREADS"),
      YOUTUBE: text(formData, "message_YOUTUBE"),
      LINKEDIN: text(formData, "message_LINKEDIN"),
    },
    ytTitle: s(formData, "ytTitle"),
    ytPrivacy: s(formData, "ytPrivacy") || "public",
    ytMadeForKids: s(formData, "ytMadeForKids") === "1",
    ytTags: s(formData, "ytTags")
      .split(",")
      .map((t) => t.trim().replace(/^#/, ""))
      .filter(Boolean),
    ytCategoryId: s(formData, "ytCategoryId") || "22",
    altText: s(formData, "altText"),
    firstComment: text(formData, "firstComment"),
    collaborators: s(formData, "collaborators")
      .split(/[\s,]+/)
      .map((u) => u.replace(/^@/, ""))
      .filter(Boolean),
    shareToFeed: s(formData, "shareToFeed") !== "0",
    thumbOffsetSec: s(formData, "thumbOffsetSec") ? Number(s(formData, "thumbOffsetSec")) : undefined,
    audioName: s(formData, "audioName"),
    autoStory: s(formData, "autoStory") === "1",
  };
  // Echo everything back so the form keeps its values after a validation error.
  const fields: Record<string, string> = {
    message: raw.message,
    link: raw.link,
    imageUrl: raw.imageUrl,
    mediaIds: raw.mediaIds.join(","),
    scheduledAt: s(formData, "scheduledLocal"),
    accountIds: raw.accountIds.join(","),
    mode: raw.mode,
    postType: raw.postType,
    message_FACEBOOK: raw.overrides.FACEBOOK,
    message_INSTAGRAM: raw.overrides.INSTAGRAM,
    message_THREADS: raw.overrides.THREADS,
    message_YOUTUBE: raw.overrides.YOUTUBE,
    message_LINKEDIN: raw.overrides.LINKEDIN,
    ytTitle: raw.ytTitle,
    ytPrivacy: raw.ytPrivacy,
    ytMadeForKids: raw.ytMadeForKids ? "1" : "0",
    ytTags: raw.ytTags.join(", "),
    ytCategoryId: raw.ytCategoryId,
    altText: raw.altText,
    firstComment: raw.firstComment,
    collaborators: raw.collaborators.join(", "),
    shareToFeed: raw.shareToFeed ? "1" : "0",
    thumbOffsetSec: s(formData, "thumbOffsetSec"),
    audioName: raw.audioName,
    autoStory: raw.autoStory ? "1" : "0",
  };
  const parsed = ComposeSchema.safeParse(raw);
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors, fields };
  const d = parsed.data;

  const selected = await prisma.socialAccount.findMany({ where: { id: { in: d.accountIds }, userId: user.id } });
  if (selected.length !== d.accountIds.length) return { message: "One of the selected accounts was not found.", fields };

  if (new Set(d.mediaIds).size !== d.mediaIds.length) return { errors: { mediaIds: ["The same file is attached twice."] }, fields };
  const found = d.mediaIds.length ? await prisma.media.findMany({ where: { id: { in: d.mediaIds }, userId: user.id } }) : [];
  if (found.length !== d.mediaIds.length) return { errors: { mediaIds: ["One of the uploaded files was not found. Upload it again."] }, fields };
  // Keep the order the user chose.
  const media: (MediaInfo & { id: string })[] = d.mediaIds.map((id) => found.find((m) => m.id === id)!);

  // Accounts that can't receive this kind of post (e.g. YouTube without a video) are left out; the rest still go.
  const accounts = selected.filter((a) => !skipReason(a.platform, { message: d.message, media, postType: d.postType }));
  if (!accounts.length) {
    const reasons = [...new Set(selected.map((a) => skipReason(a.platform, { message: d.message, media, postType: d.postType })!))];
    return { errors: { platform: reasons }, message: "None of the selected accounts can receive this post.", fields };
  }
  const inactive = accounts.filter((a) => a.status !== "ACTIVE");
  if (inactive.length && d.mode !== "draft") {
    return { message: `Reconnect ${inactive.map((a) => a.name).join(", ")} before publishing to ${inactive.length > 1 ? "them" : "it"}.`, fields };
  }

  const options: PostOptions = {
    altText: d.altText || undefined,
    firstComment: d.firstComment || undefined,
    collaborators: d.collaborators.length ? d.collaborators : undefined,
    shareToFeed: d.postType === "REEL" || media[0]?.kind === "VIDEO" ? d.shareToFeed : undefined,
    thumbOffsetMs: d.thumbOffsetSec !== undefined ? Math.round(d.thumbOffsetSec * 1000) : undefined,
    audioName: d.audioName || undefined,
    autoStory: d.autoStory && d.postType !== "STORY" && accounts.some((a) => a.platform === "FACEBOOK" || a.platform === "INSTAGRAM") ? true : undefined,
    ...(accounts.some((a) => a.platform === "YOUTUBE")
      ? {
          ytTitle: d.ytTitle.trim(),
          ytPrivacy: d.ytPrivacy,
          ytMadeForKids: d.ytMadeForKids,
          ytTags: d.ytTags.length ? d.ytTags : undefined,
          ytCategoryId: d.ytCategoryId,
        }
      : {}),
  };
  // Each platform can have its own caption; empty override = use the main text.
  const messageFor = (platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN") => d.overrides[platform].trim() || d.message;

  // Per-platform rules (caption length, hashtags, media type/aspect ratio/duration, post type...).
  if (d.mode !== "draft") {
    const problems: string[] = [];
    for (const a of accounts) {
      const errors = validateForPlatform(a.platform, {
        message: messageFor(a.platform),
        link: d.link,
        imageUrl: d.imageUrl,
        media,
        postType: d.postType,
        options,
      }).filter((i) => i.level === "error");
      for (const e of errors) problems.push(`${a.platform !== "FACEBOOK" && a.username ? "@" + a.username : a.name}: ${e.message}`);
    }
    if (problems.length) return { errors: { platform: problems }, fields };
  }

  // Avoid accidental double submits of the same content within a minute.
  const dupe = await prisma.post.findFirst({
    where: {
      userId: user.id,
      accountId: { in: accounts.map((a) => a.id) },
      message: d.message,
      imageUrl: d.imageUrl || null,
      media: d.mediaIds.length ? { some: { mediaId: { in: d.mediaIds } } } : { none: {} },
      createdAt: { gte: new Date(Date.now() - 60_000) },
      status: { notIn: ["FAILED", "CANCELLED"] },
    },
  });
  if (dupe) return { message: "You just created this same post. Check the Posts page before sending it again.", fields };

  const batchId = randomBytes(8).toString("hex");
  const scheduledAt = d.mode === "schedule" ? new Date(d.scheduledAt) : null;
  const status = d.mode === "schedule" ? "SCHEDULED" : d.mode === "draft" ? "DRAFT" : "PUBLISHING";

  const posts = await prisma.$transaction(
    accounts.map((a) =>
      prisma.post.create({
        data: {
          userId: user.id,
          accountId: a.id,
          batchId,
          message: messageFor(a.platform),
          link: d.link || null,
          imageUrl: d.imageUrl || null,
          media: { create: media.map((m, position) => ({ mediaId: m.id, position })) },
          postType: d.postType,
          options: options as Prisma.InputJsonValue,
          status,
          scheduledAt,
        },
      }),
    ),
  );

  if (d.mode === "now") {
    await Promise.all(posts.map((p) => publishPost(p.id)));
  } else if (d.mode === "schedule") {
    for (const p of posts) {
      await logActivity({
        userId: user.id,
        accountId: p.accountId,
        action: ACTIONS.POST_SCHEDULE,
        detail: `${scheduledAt!.toISOString()} · ${(d.message || `${media.length} media item(s)`).slice(0, 120)}`,
      });
    }
  }

  revalidatePath("/dashboard", "layout");
  redirect(`/dashboard/social/posts?batch=${batchId}`);
}

async function ownedPost(userId: string, id: string) {
  return prisma.post.findFirst({ where: { id, userId }, include: { account: true } });
}

export async function publishPostNow(formData: FormData) {
  const user = await requireUser();
  const post = await ownedPost(user.id, s(formData, "postId"));
  if (!post || !["DRAFT", "FAILED", "SCHEDULED", "CANCELLED", "REMOVED"].includes(post.status)) return;
  await publishPost(post.id);
  revalidatePath("/dashboard", "layout");
}

export async function cancelPost(formData: FormData) {
  const user = await requireUser();
  const post = await ownedPost(user.id, s(formData, "postId"));
  if (!post || post.status !== "SCHEDULED") return;
  await prisma.post.update({ where: { id: post.id }, data: { status: "CANCELLED" } });
  await logActivity({ userId: user.id, accountId: post.accountId, action: ACTIONS.POST_CANCEL, detail: post.message.slice(0, 140) });
  revalidatePath("/dashboard", "layout");
}

export async function deletePost(formData: FormData) {
  const user = await requireUser();
  const post = await ownedPost(user.id, s(formData, "postId"));
  if (!post) return;

  // Facebook posts can be removed from the Page too. Instagram's API doesn't allow deleting media.
  if (
    post.status === "PUBLISHED" &&
    post.externalId &&
    (post.account.platform === "FACEBOOK" || post.account.platform === "LINKEDIN") &&
    s(formData, "remote") === "1"
  ) {
    const acc = await getOwnedAccount(user.id, post.accountId);
    try {
      if (acc) await content.deleteFacebookPost(acc, post.externalId);
    } catch (e) {
      await logActivity({ userId: user.id, accountId: post.accountId, action: ACTIONS.POST_DELETE, detail: errorMessage(e), success: false });
      revalidatePath("/dashboard", "layout");
      return;
    }
  }
  await prisma.post.delete({ where: { id: post.id } });
  await logActivity({ userId: user.id, accountId: post.accountId, action: ACTIONS.POST_DELETE, detail: post.message.slice(0, 140) });
  revalidatePath("/dashboard", "layout");
}

/** Delete a post straight from the live feed (Facebook only). */
export async function deleteLivePost(formData: FormData) {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  const postId = s(formData, "postId");
  if (!acc || (acc.platform !== "FACEBOOK" && acc.platform !== "LINKEDIN") || !postId) return;
  try {
    await content.deleteFacebookPost(acc, postId);
    await prisma.post.deleteMany({ where: { userId: user.id, externalId: postId } });
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.POST_DELETE, detail: postId });
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.POST_DELETE, detail: errorMessage(e), success: false });
  }
  revalidatePath(`/dashboard/social/accounts/${acc.id}`);
  redirect(`/dashboard/social/accounts/${acc.id}`);
}

// ─── Comments ────────────────────────────────────────────────────────────

export async function moderateComment(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  const commentId = s(formData, "commentId");
  const op = s(formData, "op");
  const postId = s(formData, "postId");
  if (!acc || !commentId) return { message: "Comment not found" };

  const map = {
    reply: ACTIONS.COMMENT_REPLY,
    hide: ACTIONS.COMMENT_HIDE,
    unhide: ACTIONS.COMMENT_UNHIDE,
    delete: ACTIONS.COMMENT_DELETE,
  } as const;
  if (!(op in map)) return { message: "Unknown action" };
  const action = map[op as keyof typeof map];

  try {
    if (op === "reply") {
      const message = s(formData, "message");
      if (!message) return { errors: { message: ["Write a reply"] }, message: "Write a reply" };
      const max = acc.platform === "INSTAGRAM" ? 2200 : 8000;
      if (message.length > max) return { message: `Replies can be at most ${max.toLocaleString()} characters.` };
      await content.replyToComment(acc, commentId, message);
    } else if (op === "hide" || op === "unhide") {
      await content.setCommentHidden(acc, commentId, op === "hide");
    } else {
      await content.deleteComment(acc, commentId);
    }
    await logActivity({ userId: user.id, accountId: acc.id, action, detail: commentId });
    invalidateInbox(user.id);
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({ userId: user.id, accountId: acc.id, action, detail: errorMessage(e), success: false });
    return { message: errorMessage(e) };
  }
  revalidatePath(`/dashboard/social/accounts/${acc.id}/posts/${encodeURIComponent(postId)}`);
  revalidatePath("/dashboard/social/inbox");
  return { ok: true, message: op === "reply" ? "Reply posted" : "Done" };
}

// ─── Post controls ───────────────────────────────────────────────────────

export async function editPostText(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  const postId = s(formData, "postId");
  const raw = formData.get("message");
  const message = typeof raw === "string" ? raw.replace(/\r\n/g, "\n").trim() : "";
  if (!acc || !postId) return { message: "Post not found" };
  if (acc.platform !== "FACEBOOK") return { message: "Instagram doesn't allow editing captions after publishing." };
  if (!message) return { errors: { message: ["Text can't be empty"] }, fields: { message } };
  if (message.length > 63206) return { errors: { message: ["Text is too long"] }, fields: { message } };

  try {
    await editFacebookPostText(acc, postId, message);
    await prisma.post.updateMany({ where: { userId: user.id, externalId: postId }, data: { message } });
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.POST_EDIT, detail: message.slice(0, 140) });
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.POST_EDIT, detail: errorMessage(e), success: false });
    return { message: errorMessage(e), fields: { message } };
  }
  revalidatePath(`/dashboard/social/accounts/${acc.id}/posts/${encodeURIComponent(postId)}`);
  return { ok: true, message: "Post text updated on Facebook." };
}

export async function toggleInstagramComments(formData: FormData) {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  const mediaId = s(formData, "postId");
  const enable = s(formData, "enable") === "1";
  if (!acc || acc.platform !== "INSTAGRAM" || !mediaId) return;
  try {
    await setInstagramComments(acc, mediaId, enable);
    await logActivity({ userId: user.id, accountId: acc.id, action: enable ? ACTIONS.COMMENTS_ON : ACTIONS.COMMENTS_OFF, detail: mediaId });
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({
      userId: user.id,
      accountId: acc.id,
      action: enable ? ACTIONS.COMMENTS_ON : ACTIONS.COMMENTS_OFF,
      detail: errorMessage(e),
      success: false,
    });
  }
  revalidatePath(`/dashboard/social/accounts/${acc.id}/posts/${encodeURIComponent(mediaId)}`);
}

/** Calendar drag & drop: move a scheduled post (or schedule a draft) to a new time. */
export async function reschedulePost(postId: string, iso: string): Promise<{ ok: boolean; message?: string }> {
  const user = await requireUser();
  const post = await prisma.post.findFirst({
    where: { id: postId, userId: user.id },
    include: { account: true, media: { orderBy: { position: "asc" }, include: { media: true } } },
  });
  if (!post) return { ok: false, message: "Post not found." };
  if (post.status !== "SCHEDULED" && post.status !== "DRAFT") return { ok: false, message: "Only scheduled posts and drafts can be moved." };

  const problem = validateSchedule(iso);
  if (problem) return { ok: false, message: problem };
  if (post.account.status !== "ACTIVE") return { ok: false, message: `Reconnect ${post.account.name} first.` };

  if (post.status === "DRAFT") {
    const errors = validateForPlatform(post.account.platform, {
      message: post.message,
      link: post.link ?? undefined,
      imageUrl: post.imageUrl ?? undefined,
      media: post.media.map((m) => m.media),
      postType: post.postType,
      options: (post.options as PostOptions | null) ?? {},
    }).filter((i) => i.level !== "warning");
    if (errors.length) return { ok: false, message: `Can't schedule this draft: ${errors.map((e) => e.message).join(" ")}` };
  }

  const when = new Date(iso);
  // Only move it if it hasn't been picked up by the publisher in the meantime.
  const moved = await prisma.post.updateMany({
    where: { id: post.id, status: post.status },
    data: { status: "SCHEDULED", scheduledAt: when, error: null },
  });
  if (!moved.count) return { ok: false, message: "This post changed in the meantime. Refresh and try again." };
  await logActivity({
    userId: user.id,
    accountId: post.accountId,
    action: ACTIONS.RESCHEDULE,
    detail: `${when.toISOString()} · ${post.message.slice(0, 100)}`,
  });
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// ─── Hashtag sets ────────────────────────────────────────────────────────

export type HashtagSetDTO = { id: string; name: string; tags: string };

export async function saveHashtagSet(name: string, tags: string): Promise<{ ok: boolean; message?: string; set?: HashtagSetDTO }> {
  const user = await requireUser();
  const cleanName = name.trim().slice(0, 60);
  const list = [
    ...new Set(
      tags
        .split(/[\s,]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((t) => (t.startsWith("#") ? t : `#${t}`)),
    ),
  ];
  if (!cleanName) return { ok: false, message: "Give the set a name." };
  if (!list.length) return { ok: false, message: "Add at least one hashtag." };
  if (list.length > 30) return { ok: false, message: "Instagram allows at most 30 hashtags per post." };
  const bad = list.filter((t) => !/^#[\p{L}\p{N}_]+$/u.test(t));
  if (bad.length) return { ok: false, message: `Not valid hashtags: ${bad.join(" ")}` };
  const count = await prisma.hashtagSet.count({ where: { userId: user.id } });
  const existing = await prisma.hashtagSet.findUnique({ where: { userId_name: { userId: user.id, name: cleanName } } });
  if (!existing && count >= 50) return { ok: false, message: "You can keep up to 50 hashtag sets." };
  const set = await prisma.hashtagSet.upsert({
    where: { userId_name: { userId: user.id, name: cleanName } },
    create: { userId: user.id, name: cleanName, tags: list.join(" ") },
    update: { tags: list.join(" ") },
  });
  return { ok: true, set: { id: set.id, name: set.name, tags: set.tags } };
}

export async function deleteHashtagSet(id: string): Promise<{ ok: boolean }> {
  const user = await requireUser();
  await prisma.hashtagSet.deleteMany({ where: { id, userId: user.id } });
  return { ok: true };
}

// ─── Inbox ───────────────────────────────────────────────────────────────

export async function sendInboxReply(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const acc = await getOwnedAccount(user.id, s(formData, "accountId"));
  const recipientId = s(formData, "recipientId");
  const message = text(formData, "message");
  if (!acc || !recipientId) return { message: "Conversation not found." };
  if (!message) return { errors: { message: ["Write a message"] } };
  if (message.length > 2000) return { errors: { message: ["Messages can be at most 2,000 characters"] }, fields: { message } };
  try {
    await sendReply(acc, recipientId, message);
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.INBOX_REPLY, detail: message.slice(0, 140) });
    invalidateInbox(user.id);
  } catch (e) {
    await recordAccountError(acc.id, e);
    await logActivity({ userId: user.id, accountId: acc.id, action: ACTIONS.INBOX_REPLY, detail: errorMessage(e), success: false });
    return { message: errorMessage(e), fields: { message } };
  }
  revalidatePath(`/dashboard/social/inbox`);
  return { ok: true, message: "Sent." };
}

// ─── WhatsApp ────────────────────────────────────────────────────────────

export async function sendWhatsAppTemplate(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const phoneNumberId = s(formData, "phoneNumberId");
  const wabaId = s(formData, "wabaId");
  const templateKey = s(formData, "template"); // "name|language"
  const to = s(formData, "to").replace(/[\s()+-]/g, "");
  const fields = { to: s(formData, "to"), template: templateKey, phoneNumberId };

  if (!/^\d{8,15}$/.test(to)) return { errors: { to: ["Enter the number with country code, digits only (e.g. 919876543210)"] }, fields };
  const [name, language] = templateKey.split("|");
  if (!name || !language) return { errors: { template: ["Choose an approved template"] }, fields };

  const fb = await userFacebookToken(user.id);
  if (!fb) return { message: "Connect Facebook first.", fields };
  // Only allow numbers/templates that belong to this user's WhatsApp accounts.
  const wabas = await listWhatsApp(fb.token).catch(() => []);
  const waba = wabas.find((w) => w.id === wabaId);
  if (!waba || !waba.phones.some((p) => p.id === phoneNumberId)) return { message: "That WhatsApp number isn't available to you.", fields };
  const tpl = waba.templates.find((t) => t.name === name && t.language === language);
  if (!tpl || tpl.status !== "APPROVED") return { errors: { template: ["Only approved templates can be sent"] }, fields };
  if (tpl.variables > 0) return { errors: { template: ["Templates with {{variables}} aren't supported here yet"] }, fields };

  try {
    await sendTemplate(fb.token, phoneNumberId, to, name, language);
    await logActivity({ userId: user.id, action: ACTIONS.WHATSAPP_SEND, detail: `${name} → +${to.slice(0, 4)}…${to.slice(-2)}` });
  } catch (e) {
    await logActivity({ userId: user.id, action: ACTIONS.WHATSAPP_SEND, detail: errorMessage(e), success: false });
    return { message: errorMessage(e), fields };
  }
  return { ok: true, message: `Template "${name}" sent.` };
}
