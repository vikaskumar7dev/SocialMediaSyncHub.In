import "server-only";
import { prisma } from "@/lib/db";
import type { OwnedAccount } from "@/lib/meta/accounts";
import type { CommentItem, FeedItem } from "@/lib/meta/content";
import {
  commentThread,
  createComment,
  deletePost,
  deleteComment,
  enc,
  fromLittleText,
  getPost,
  isOrg,
  li,
  linkedinUserInfo,
  listComments,
  listPosts,
  organizationFollowers,
  postUrl,
  socialMetadata,
  type LiComment,
  type LiPost,
} from "./api";

/**
 * Feed, comments and profile for LinkedIn accounts.
 * Company Pages are read from LinkedIn. Member profiles can't be read back (LinkedIn closed r_member_social),
 * so a profile's feed shows the posts published from SocialMediaSyncHub.
 */

const mediaType = (p: LiPost) =>
  p.content?.media?.id?.includes(":video:")
    ? "VIDEO"
    : p.content?.multiImage
      ? "CAROUSEL_ALBUM"
      : p.content?.media
        ? "IMAGE"
        : p.content?.article
          ? "LINK"
          : "TEXT";

function feedItem(p: LiPost, m?: { likes: number; comments: number }): FeedItem {
  return {
    id: p.id,
    text: fromLittleText(p.commentary ?? ""),
    createdAt: new Date(p.publishedAt ?? p.createdAt ?? Date.now()).toISOString(),
    permalink: postUrl(p.id),
    imageUrl: null, // LinkedIn returns image URNs, not URLs
    mediaType: mediaType(p),
    likes: m?.likes ?? 0,
    comments: m?.comments ?? 0,
    shares: 0,
  };
}

async function postsFromApp(acc: OwnedAccount, limit: number, externalId?: string): Promise<FeedItem[]> {
  const rows = await prisma.post.findMany({
    where: { accountId: acc.id, status: "PUBLISHED", externalId: externalId ?? { not: null } },
    orderBy: { publishedAt: "desc" },
    take: limit,
    select: { externalId: true, message: true, publishedAt: true, permalink: true, imageUrl: true, media: { take: 1, include: { media: true } } },
  });
  const stats = await socialMetadata(
    acc.token,
    rows.map((r) => r.externalId!),
  ).catch(() => ({}) as Record<string, { likes: number; comments: number }>);
  return rows.map((r) => ({
    id: r.externalId!,
    text: r.message,
    createdAt: (r.publishedAt ?? new Date()).toISOString(),
    permalink: r.permalink ?? postUrl(r.externalId!),
    imageUrl: r.imageUrl ?? null,
    mediaType: r.media[0]?.media.kind ?? "TEXT",
    likes: stats[r.externalId!]?.likes ?? 0,
    comments: stats[r.externalId!]?.comments ?? 0,
    shares: 0,
  }));
}

export async function liFeed(acc: OwnedAccount, limit: number): Promise<FeedItem[]> {
  if (!isOrg(acc.externalId)) return postsFromApp(acc, limit);
  const posts = (await listPosts(acc.token, acc.externalId, limit)).filter((p) => p.lifecycleState !== "DELETED");
  const stats = await socialMetadata(
    acc.token,
    posts.map((p) => p.id),
  );
  return posts.map((p) => feedItem(p, stats[p.id]));
}

export async function liFeedItem(acc: OwnedAccount, id: string): Promise<FeedItem> {
  if (!isOrg(acc.externalId)) {
    const [item] = await postsFromApp(acc, 1, id);
    if (!item)
      throw new Error("This LinkedIn post wasn't published from SocialMediaSyncHub, so it can't be shown (LinkedIn doesn't let apps read profile posts).");
    return item;
  }
  const [p, stats] = await Promise.all([getPost(acc.token, id), socialMetadata(acc.token, [id])]);
  return feedItem(p, stats[id]);
}

async function orgNames(token: string, urns: string[]) {
  const ids = [...new Set(urns.filter(isOrg).map((u) => u.split(":").pop()!))];
  if (!ids.length) return {} as Record<string, string>;
  const r = await li
    .getCached<{ results?: Record<string, { localizedName?: string }> }>(`organizationsLookup?ids=List(${ids.join(",")})`, token)
    .catch(() => ({ results: {} as Record<string, { localizedName?: string }> }));
  return Object.fromEntries(Object.entries(r.results ?? {}).map(([id, o]) => [`urn:li:organization:${id}`, o.localizedName ?? "LinkedIn Page"]));
}

function mapComment(c: LiComment, acc: OwnedAccount, names: Record<string, string>): CommentItem {
  const mine = c.actor === acc.externalId;
  return {
    id: c.commentUrn ?? c.id,
    text: fromLittleText(c.message?.text ?? ""),
    author: mine ? acc.name : (names[c.actor ?? ""] ?? "LinkedIn member"),
    createdAt: new Date(c.created?.time ?? Date.now()).toISOString(),
    likes: c.likesSummary?.aggregatedTotalLikes ?? c.likesSummary?.totalLikes ?? 0,
    hidden: false,
    canHide: false, // LinkedIn has no "hide comment"
    canDelete: mine || isOrg(acc.externalId),
    replies: [],
  };
}

export async function liComments(acc: OwnedAccount, postUrn: string): Promise<CommentItem[]> {
  const top = await listComments(acc.token, postUrn);
  // Replies, for comments that have some (bounded so big threads stay fast).
  const withReplies = top.filter((c) => (c.commentsSummary?.aggregatedTotalComments ?? 0) > 0 && c.commentUrn).slice(0, 10);
  const nested = await Promise.all(withReplies.map((c) => listComments(acc.token, c.commentUrn!).catch(() => [] as LiComment[])));
  const names = await orgNames(
    acc.token,
    [...top, ...nested.flat()].map((c) => c.actor ?? ""),
  );
  return top.map((c) => {
    const i = withReplies.indexOf(c);
    return { ...mapComment(c, acc, names), replies: i >= 0 ? nested[i].map((r) => mapComment(r, acc, names)) : [] };
  });
}

export async function liReply(acc: OwnedAccount, commentUrn: string, message: string) {
  const object = commentThread(commentUrn);
  if (!object) throw new Error("Unknown LinkedIn comment.");
  return createComment(acc.token, acc.externalId, object, message, commentUrn);
}

export const liDeleteComment = (acc: OwnedAccount, commentUrn: string) => deleteComment(acc.token, commentUrn, acc.externalId);

export async function liProfile(acc: OwnedAccount) {
  if (isOrg(acc.externalId)) {
    const id = acc.externalId.split(":").pop()!;
    const [o, followers] = await Promise.all([
      li.get<{ localizedName?: string; vanityName?: string }>(`organizations/${id}`, acc.token),
      organizationFollowers(acc.token, acc.externalId).catch(() => null),
    ]);
    return { name: o.localizedName ?? acc.name, followers, pictureUrl: acc.pictureUrl, mediaCount: null };
  }
  const me = await linkedinUserInfo(acc.token);
  return { name: me.name ?? acc.name, followers: null, pictureUrl: me.picture ?? acc.pictureUrl, mediaCount: null };
}

export { enc };

export const liDeletePost = (acc: OwnedAccount, postUrn: string) => deletePost(acc.token, postUrn);
