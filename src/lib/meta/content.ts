import "server-only";
import { graph, type Paged } from "./graph";
import type { OwnedAccount } from "./accounts";
import * as Y from "@/lib/google/youtube";
import * as L from "@/lib/linkedin/content";

function ytItem(v: Y.YtVideo): FeedItem {
  return {
    id: v.id,
    text: v.snippet.title + (v.snippet.description ? `\n\n${v.snippet.description}` : ""),
    createdAt: v.snippet.publishedAt,
    permalink: Y.watchUrl(v.id),
    imageUrl: Y.thumb(v),
    mediaType: "VIDEO",
    likes: Number(v.statistics?.likeCount ?? 0),
    comments: Number(v.statistics?.commentCount ?? 0),
    shares: 0,
  };
}
import {
  threads,
  threadsFeed,
  threadsFollowers,
  threadsHideReply,
  threadsImage,
  threadsPostMetrics,
  threadsReplies,
  publishThread,
  THREADS_POST_FIELDS,
  type ThreadsPost,
} from "./threads";

function threadsItem(p: ThreadsPost, m: Record<string, number>): FeedItem {
  const img = threadsImage(p);
  return {
    id: p.id,
    text: p.text ?? "",
    createdAt: p.timestamp,
    permalink: p.permalink ?? null,
    imageUrl: img[0] ?? null,
    mediaType: p.media_type ?? null,
    likes: m.likes ?? 0,
    comments: m.replies ?? 0,
    shares: (m.reposts ?? 0) + (m.quotes ?? 0) + (m.shares ?? 0),
  };
}

// Normalised shapes so the UI treats Facebook and Instagram the same way.

export type FeedItem = {
  id: string;
  text: string;
  createdAt: string;
  permalink: string | null;
  imageUrl: string | null;
  mediaType: string | null;
  likes: number;
  comments: number;
  shares: number;
};

export type CommentItem = {
  id: string;
  text: string;
  author: string;
  createdAt: string;
  likes: number;
  hidden: boolean;
  canHide: boolean;
  canDelete: boolean;
  replies: CommentItem[];
};

type FbPost = {
  id: string;
  message?: string;
  story?: string;
  created_time: string;
  permalink_url?: string;
  full_picture?: string;
  status_type?: string;
  shares?: { count: number };
  comments?: { summary?: { total_count: number } };
  reactions?: { summary?: { total_count: number } };
};

type IgMedia = {
  id: string;
  caption?: string;
  timestamp: string;
  permalink?: string;
  media_type?: string;
  media_url?: string;
  thumbnail_url?: string;
  like_count?: number;
  comments_count?: number;
};

export async function getFeed(acc: OwnedAccount, limit = 12): Promise<FeedItem[]> {
  if (acc.platform === "LINKEDIN") return L.liFeed(acc, limit);
  if (acc.platform === "YOUTUBE") return (await Y.recentVideos(acc.externalId, acc.token, limit)).map(ytItem);
  if (acc.platform === "THREADS") return (await threadsFeed(acc.externalId, acc.token, Math.min(limit, 50))).map((x) => threadsItem(x.post, x.metrics));
  if (acc.platform === "FACEBOOK") {
    const res = await graph.get<Paged<FbPost>>(`${acc.externalId}/published_posts`, acc.token, {
      fields:
        "id,message,story,created_time,permalink_url,full_picture,status_type,shares," + "comments.summary(true).limit(0),reactions.summary(true).limit(0)",
      limit,
    });
    return res.data.map((p) => ({
      id: p.id,
      text: p.message ?? p.story ?? "",
      createdAt: p.created_time,
      permalink: p.permalink_url ?? null,
      imageUrl: p.full_picture ?? null,
      mediaType: p.status_type ?? null,
      likes: p.reactions?.summary?.total_count ?? 0,
      comments: p.comments?.summary?.total_count ?? 0,
      shares: p.shares?.count ?? 0,
    }));
  }

  const res = await graph.get<Paged<IgMedia>>(`${acc.externalId}/media`, acc.token, {
    fields: "id,caption,timestamp,permalink,media_type,media_url,thumbnail_url,like_count,comments_count",
    limit,
  });
  return res.data.map((m) => ({
    id: m.id,
    text: m.caption ?? "",
    createdAt: m.timestamp,
    permalink: m.permalink ?? null,
    imageUrl: m.media_type === "VIDEO" ? (m.thumbnail_url ?? null) : (m.media_url ?? null),
    mediaType: m.media_type ?? null,
    likes: m.like_count ?? 0,
    comments: m.comments_count ?? 0,
    shares: 0,
  }));
}

export async function getFeedItem(acc: OwnedAccount, id: string): Promise<FeedItem> {
  if (acc.platform === "LINKEDIN") return L.liFeedItem(acc, id);
  if (acc.platform === "YOUTUBE") return ytItem(await Y.videoById(id, acc.token));
  if (acc.platform === "THREADS") {
    const [p, m] = await Promise.all([
      threads.get<ThreadsPost>(id, acc.token, { fields: THREADS_POST_FIELDS }),
      threadsPostMetrics(id, acc.token).catch(() => ({})),
    ]);
    return threadsItem(p, m);
  }
  if (acc.platform === "FACEBOOK") {
    const p = await graph.get<FbPost>(id, acc.token, {
      fields:
        "id,message,story,created_time,permalink_url,full_picture,status_type,shares," + "comments.summary(true).limit(0),reactions.summary(true).limit(0)",
    });
    return {
      id: p.id,
      text: p.message ?? p.story ?? "",
      createdAt: p.created_time,
      permalink: p.permalink_url ?? null,
      imageUrl: p.full_picture ?? null,
      mediaType: p.status_type ?? null,
      likes: p.reactions?.summary?.total_count ?? 0,
      comments: p.comments?.summary?.total_count ?? 0,
      shares: p.shares?.count ?? 0,
    };
  }
  const m = await graph.get<IgMedia>(id, acc.token, {
    fields: "id,caption,timestamp,permalink,media_type,media_url,thumbnail_url,like_count,comments_count",
  });
  return {
    id: m.id,
    text: m.caption ?? "",
    createdAt: m.timestamp,
    permalink: m.permalink ?? null,
    imageUrl: m.media_type === "VIDEO" ? (m.thumbnail_url ?? null) : (m.media_url ?? null),
    mediaType: m.media_type ?? null,
    likes: m.like_count ?? 0,
    comments: m.comments_count ?? 0,
    shares: 0,
  };
}

type FbComment = {
  id: string;
  message?: string;
  from?: { name?: string };
  created_time: string;
  like_count?: number;
  is_hidden?: boolean;
  can_hide?: boolean;
  can_remove?: boolean;
  comments?: { data: FbComment[] };
};

type IgComment = {
  id: string;
  text?: string;
  username?: string;
  timestamp: string;
  like_count?: number;
  hidden?: boolean;
  replies?: { data: IgComment[] };
};

function mapFb(c: FbComment): CommentItem {
  return {
    id: c.id,
    text: c.message ?? "",
    author: c.from?.name ?? "Facebook user",
    createdAt: c.created_time,
    likes: c.like_count ?? 0,
    hidden: c.is_hidden ?? false,
    canHide: c.can_hide ?? false,
    canDelete: c.can_remove ?? false,
    replies: (c.comments?.data ?? []).map(mapFb),
  };
}

function mapIg(c: IgComment): CommentItem {
  return {
    id: c.id,
    text: c.text ?? "",
    author: c.username ? `@${c.username}` : "Instagram user",
    createdAt: c.timestamp,
    likes: c.like_count ?? 0,
    hidden: c.hidden ?? false,
    canHide: true,
    canDelete: true,
    replies: (c.replies?.data ?? []).map(mapIg),
  };
}

export async function getComments(acc: OwnedAccount, objectId: string): Promise<CommentItem[]> {
  if (acc.platform === "LINKEDIN") return L.liComments(acc, objectId);
  if (acc.platform === "YOUTUBE") {
    return (await Y.commentThreads(acc.token, { videoId: objectId })).map((t) => ({
      ...Y.mapYtComment(t.snippet.topLevelComment, acc.externalId),
      replies: (t.replies?.comments ?? []).map((r) => ({
        ...Y.mapYtComment(r, acc.externalId),
        replies: [],
      })),
    }));
  }
  if (acc.platform === "THREADS") {
    return (await threadsReplies(objectId, acc.token)).map((r) => ({
      id: r.id,
      text: r.text ?? "",
      author: r.username ? `@${r.username}` : "Threads user",
      createdAt: r.timestamp,
      likes: 0,
      hidden: r.hide_status === "HIDDEN",
      canHide: true,
      canDelete: false, // Threads doesn't let you delete other people's replies
      replies: [],
    }));
  }
  if (acc.platform === "FACEBOOK") {
    const fields = "id,message,from,created_time,like_count,is_hidden,can_hide,can_remove";
    const res = await graph.get<Paged<FbComment>>(`${objectId}/comments`, acc.token, {
      fields: `${fields},comments.limit(25){${fields}}`,
      filter: "toplevel",
      order: "reverse_chronological",
      limit: 50,
    });
    return res.data.map(mapFb);
  }
  const fields = "id,text,username,timestamp,like_count,hidden";
  const res = await graph.get<Paged<IgComment>>(`${objectId}/comments`, acc.token, {
    fields: `${fields},replies{${fields}}`,
    limit: 50,
  });
  return res.data.map(mapIg);
}

export async function replyToComment(acc: OwnedAccount, commentId: string, message: string) {
  if (acc.platform === "LINKEDIN") return L.liReply(acc, commentId, message);
  if (acc.platform === "YOUTUBE") return Y.ytReply(acc.token, commentId, message);
  if (acc.platform === "THREADS")
    return publishThread(acc.externalId, acc.token, {
      text: message,
      imageUrls: [],
      replyToId: commentId,
    });
  if (acc.platform === "FACEBOOK") {
    return graph.post<{ id: string }>(`${commentId}/comments`, acc.token, {
      message,
    });
  }
  return graph.post<{ id: string }>(`${commentId}/replies`, acc.token, {
    message,
  });
}

export async function setCommentHidden(acc: OwnedAccount, commentId: string, hidden: boolean) {
  if (acc.platform === "LINKEDIN") throw new Error("LinkedIn doesn't let apps hide comments. Delete it instead.");
  if (acc.platform === "YOUTUBE") return Y.ytSetHidden(acc.token, commentId, hidden);
  if (acc.platform === "THREADS") return threadsHideReply(commentId, acc.token, hidden);
  if (acc.platform === "FACEBOOK") {
    return graph.post(commentId, acc.token, { is_hidden: hidden });
  }
  return graph.post(commentId, acc.token, { hide: hidden });
}

export async function deleteComment(acc: OwnedAccount, commentId: string) {
  if (acc.platform === "LINKEDIN") return L.liDeleteComment(acc, commentId);
  if (acc.platform === "YOUTUBE") return Y.ytDeleteComment(acc.token, commentId);
  if (acc.platform === "THREADS") throw new Error("Threads doesn't allow deleting other people's replies. Hide it instead.");
  return graph.del(commentId, acc.token);
}

/** Facebook and LinkedIn: Instagram's API does not allow deleting published media. */
export async function deleteFacebookPost(acc: OwnedAccount, postId: string) {
  if (acc.platform === "LINKEDIN") return L.liDeletePost(acc, postId);
  return graph.del(postId, acc.token);
}

export async function fetchProfile(acc: OwnedAccount) {
  if (acc.platform === "LINKEDIN") return L.liProfile(acc);
  if (acc.platform === "YOUTUBE") {
    const r = await Y.yt.get<{
      items?: {
        snippet: { title: string; thumbnails?: { medium?: { url: string } } };
        statistics?: {
          subscriberCount?: string;
          videoCount?: string;
          hiddenSubscriberCount?: boolean;
        };
      }[];
    }>("channels", acc.token, {
      part: "snippet,statistics",
      id: acc.externalId,
    });
    const c = r.items?.[0];
    if (!c) throw new Error("Channel not found.");
    return {
      name: c.snippet.title,
      followers: c.statistics?.hiddenSubscriberCount ? null : Number(c.statistics?.subscriberCount ?? 0),
      pictureUrl: c.snippet.thumbnails?.medium?.url ?? null,
      mediaCount: Number(c.statistics?.videoCount ?? 0),
    };
  }
  if (acc.platform === "THREADS") {
    const p = await threads.get<{
      name?: string;
      username: string;
      threads_profile_picture_url?: string;
    }>("me", acc.token, {
      fields: "name,username,threads_profile_picture_url",
    });
    return {
      name: p.name || p.username,
      followers: await threadsFollowers(acc.externalId, acc.token).catch(() => null),
      pictureUrl: p.threads_profile_picture_url ?? null,
      mediaCount: null,
    };
  }
  if (acc.platform === "FACEBOOK") {
    const p = await graph.get<{
      name: string;
      followers_count?: number;
      fan_count?: number;
      picture?: { data?: { url?: string } };
    }>(acc.externalId, acc.token, {
      fields: "name,followers_count,fan_count,picture{url}",
    });
    return {
      name: p.name,
      followers: p.followers_count ?? p.fan_count ?? null,
      pictureUrl: p.picture?.data?.url ?? null,
      mediaCount: null,
    };
  }
  const p = await graph.get<{
    name?: string;
    username?: string;
    followers_count?: number;
    media_count?: number;
    profile_picture_url?: string;
  }>(acc.externalId, acc.token, {
    fields: "name,username,followers_count,media_count,profile_picture_url",
  });
  return {
    name: p.name || p.username || acc.name,
    followers: p.followers_count ?? null,
    pictureUrl: p.profile_picture_url ?? null,
    mediaCount: p.media_count ?? null,
  };
}
