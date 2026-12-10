import "server-only";
import { apiFetch } from "@/lib/http";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { readMediaAsBlob } from "@/lib/media";
import { graph, errorMessage, isNotFound, isPossiblyMissing, MetaApiError } from "./graph";
import { getOwnedAccount, recordAccountError, type OwnedAccount } from "./accounts";
import { ACTIONS, logActivity } from "./activity";
import { autoStoryProblem, captionFor, validateForPlatform, youtubeTitleFor, type PostOptions, type PostType } from "./rules";
import { publishThread, threads } from "./threads";
import { hasPublicBase, signedMediaUrl } from "@/lib/public-media";
import { videoById, watchUrl, ytTopLevelComment, ytUpload } from "@/lib/google/youtube";
import {
  createComment as liCreateComment,
  createPost as liCreatePost,
  getPost as liGetPost,
  isOrg as liIsOrg,
  postUrl as liPostUrl,
  uploadImage as liUploadImage,
  uploadVideo as liUploadVideo,
  type LiPostContent,
} from "@/lib/linkedin/api";

type StoredMedia = {
  id: string;
  userId: string;
  kind: "IMAGE" | "VIDEO";
  mime: string;
  ext: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  originalName: string;
};

type Content = {
  message: string;
  link?: string | null;
  imageUrl?: string | null;
  media: StoredMedia[];
  postType: PostType;
  options: PostOptions;
};

type Result = {
  externalId: string;
  permalink: string | null;
  warning?: string;
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function mediaBlob(m: StoredMedia) {
  return readMediaAsBlob(m);
}

async function permalinkFor(id: string, token: string, field: "permalink_url" | "permalink") {
  const info = await graph.get<Record<string, string | undefined>>(id, token, { fields: field }).catch(() => ({}) as Record<string, string | undefined>);
  const link = info[field];
  if (!link) return null;
  return link.startsWith("/") ? `https://www.facebook.com${link}` : link;
}

const rulesInput = (c: Content) => ({
  message: c.message,
  link: c.link ?? undefined,
  imageUrl: c.imageUrl ?? undefined,
  media: c.media,
  postType: c.postType,
  options: c.options,
});

/** Upload a video with Meta's resumable "rupload" protocol (Facebook Reels/Stories). */
async function ruploadFacebookVideo(uploadUrl: string, token: string, blob: Blob) {
  const res = await apiFetch(
    "Meta",
    uploadUrl,
    {
      method: "POST",
      headers: {
        Authorization: `OAuth ${token}`,
        offset: "0",
        file_size: String(blob.size),
      },
      body: blob,
    },
    "upload",
  );
  const text = await res.text();
  let body: { success?: boolean; message?: string; error?: { message?: string }; debug_info?: { message?: string; type?: string } } = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {}
  if (!res.ok || body.success === false) {
    console.warn(`[meta] video upload ${res.status} → ${text.slice(0, 500)}`);
    const why = body.error?.message || body.debug_info?.message || body.message || `HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`;
    throw new Error(`Video upload failed: ${why}`);
  }
}

// ─── Facebook ────────────────────────────────────────────────────────────

async function publishToFacebook(acc: OwnedAccount, c: Content): Promise<Result> {
  const text = captionFor("FACEBOOK", rulesInput(c));
  const [first] = c.media;
  const alt = c.options.altText ? { alt_text_custom: c.options.altText } : {};

  // Stories (photo or video), no caption.
  if (c.postType === "STORY") {
    if (!first) throw new Error("A Story needs a photo or video.");
    if (first.kind === "IMAGE") {
      const photo = await graph.upload<{ id: string }>(
        `${acc.externalId}/photos`,
        acc.token,
        { published: false },
        { blob: await mediaBlob(first), filename: first.originalName },
      );
      const story = await graph.post<{ post_id?: string; success?: boolean }>(`${acc.externalId}/photo_stories`, acc.token, { photo_id: photo.id });
      return { externalId: story.post_id ?? photo.id, permalink: null };
    }
    const start = await graph.post<{ video_id: string; upload_url: string }>(`${acc.externalId}/video_stories`, acc.token, { upload_phase: "start" });
    await ruploadFacebookVideo(start.upload_url, acc.token, await mediaBlob(first));
    const done = await graph.post<{ post_id?: string }>(`${acc.externalId}/video_stories`, acc.token, { upload_phase: "finish", video_id: start.video_id });
    return { externalId: done.post_id ?? start.video_id, permalink: null };
  }

  // Facebook Reels use their own upload flow.
  if (c.postType === "REEL" && first?.kind === "VIDEO") {
    const start = await graph.post<{ video_id: string; upload_url: string }>(`${acc.externalId}/video_reels`, acc.token, { upload_phase: "start" });
    await ruploadFacebookVideo(start.upload_url, acc.token, await mediaBlob(first));
    await graph.post(`${acc.externalId}/video_reels`, acc.token, {
      upload_phase: "finish",
      video_id: start.video_id,
      video_state: "PUBLISHED",
      description: text,
    });
    return {
      externalId: start.video_id,
      permalink: await permalinkFor(start.video_id, acc.token, "permalink_url"),
    };
  }

  // Several photos → one multi-photo post.
  if (c.media.length > 1) {
    const ids: string[] = [];
    for (const m of c.media) {
      const photo = await graph.upload<{ id: string }>(
        `${acc.externalId}/photos`,
        acc.token,
        { published: false, ...alt },
        { blob: await mediaBlob(m), filename: m.originalName },
      );
      ids.push(photo.id);
    }
    const params: Record<string, string> = { message: text };
    ids.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })));
    const res = await graph.post<{ id: string }>(`${acc.externalId}/feed`, acc.token, params);
    return {
      externalId: res.id,
      permalink: await permalinkFor(res.id, acc.token, "permalink_url"),
    };
  }

  if (first?.kind === "VIDEO") {
    const res = await graph.upload<{ id: string }>(
      `${acc.externalId}/videos`,
      acc.token,
      { description: text },
      { blob: await mediaBlob(first), filename: first.originalName },
      "graph-video",
    );
    return {
      externalId: res.id,
      permalink: await permalinkFor(res.id, acc.token, "permalink_url"),
    };
  }

  if (first?.kind === "IMAGE") {
    const res = await graph.upload<{ id: string; post_id?: string }>(
      `${acc.externalId}/photos`,
      acc.token,
      { caption: text, ...alt },
      { blob: await mediaBlob(first), filename: first.originalName },
    );
    const id = res.post_id ?? res.id;
    return {
      externalId: id,
      permalink: await permalinkFor(id, acc.token, "permalink_url"),
    };
  }

  if (c.imageUrl) {
    const res = await graph.post<{ id: string; post_id?: string }>(`${acc.externalId}/photos`, acc.token, { url: c.imageUrl, caption: text, ...alt });
    const id = res.post_id ?? res.id;
    return {
      externalId: id,
      permalink: await permalinkFor(id, acc.token, "permalink_url"),
    };
  }

  const res = await graph.post<{ id: string }>(`${acc.externalId}/feed`, acc.token, { message: c.message, link: c.link ?? undefined });
  return {
    externalId: res.id,
    permalink: await permalinkFor(res.id, acc.token, "permalink_url"),
  };
}

// ─── Instagram ───────────────────────────────────────────────────────────

async function waitForContainer(acc: OwnedAccount, containerId: string, attempts: number, intervalMs: number) {
  for (let i = 0; i < attempts; i++) {
    const s = await graph.get<{ status_code?: string; status?: string }>(containerId, acc.token, { fields: "status_code,status" });
    if (s.status_code === "FINISHED" || s.status_code === "PUBLISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") {
      throw new Error(`Instagram couldn't process the media: ${s.status ?? s.status_code}`);
    }
    await wait(intervalMs);
  }
  throw new Error("Instagram is still processing the media. Try publishing again in a few minutes.");
}

/**
 * Instagram and Threads only accept images by public URL. Uploaded files live on this server (often
 * localhost), so each image is stored as a temporary, unpublished photo on a Facebook Page and fetched
 * from Meta's CDN. The temporary photos are deleted afterwards.
 */
async function hostImageOnPage(pageId: string, pageToken: string, m: StoredMedia, temps: { id: string; token: string }[]) {
  const photo = await graph.upload<{ id: string }>(
    `${pageId}/photos`,
    pageToken,
    { published: false, temporary: true },
    { blob: await mediaBlob(m), filename: m.originalName },
  );
  temps.push({ id: photo.id, token: pageToken });
  const info = await graph.get<{
    images?: { source: string; width: number }[];
  }>(photo.id, pageToken, { fields: "images" });
  const best = info.images?.sort((a, b) => b.width - a.width)[0];
  if (!best) throw new Error("Couldn't prepare the image.");
  return best.source;
}

const igCollaborators = (o: PostOptions) => (o.collaborators?.length ? JSON.stringify(o.collaborators) : undefined);

/**
 * A URL Instagram/Threads can fetch for an uploaded file:
 *  1. a signed, expiring link on the public base (tunnel / production domain) when one is configured;
 *  2. otherwise, for images, a temporary unpublished photo on a Facebook Page (Meta CDN).
 */
async function publicMediaUrl(m: StoredMedia, temps: { id: string; token: string }[], page: { id: string; token: string } | null): Promise<string> {
  if (hasPublicBase()) return signedMediaUrl(m.id, m.ext);
  if (m.kind === "IMAGE" && page) return hostImageOnPage(page.id, page.token, m, temps);
  throw new Error(
    m.kind === "VIDEO"
      ? "This video must be sent by a public link. Set PUBLIC_BASE_URL to a public https address (e.g. your domain or a tunnel)."
      : "To send uploaded photos here, set PUBLIC_BASE_URL to a public https address, or connect a Facebook Page to host them.",
  );
}

/** Any active Facebook Page of the same user, to host images when no public base is set. */
async function anyUserPage(userId: string) {
  const page = await prisma.socialAccount.findFirst({
    where: { userId, platform: "FACEBOOK", status: "ACTIVE" },
  });
  return page ? { id: page.externalId, token: decrypt(page.accessTokenEnc) } : null;
}

async function publishToInstagram(acc: OwnedAccount, c: Content): Promise<Result> {
  const caption = captionFor("INSTAGRAM", rulesInput(c));
  const temps: { id: string; token: string }[] = [];
  const o = c.options;
  // Linked to a Page (Facebook Login) → stage images on that Page and upload videos directly.
  // Standalone (Instagram Login) → everything goes by public URL.
  const linkedPage = acc.pageId ? { id: acc.pageId, token: acc.token } : null;
  const imageUrlFor = async (m: StoredMedia) =>
    linkedPage ? hostImageOnPage(linkedPage.id, linkedPage.token, m, temps) : publicMediaUrl(m, temps, await anyUserPage(acc.userId));
  let containerId: string;

  /** Video container: resumable upload when linked to a Page, otherwise video_url. */
  const videoContainer = async (m: StoredMedia, params: Record<string, string | number | boolean | undefined>) => {
    if (linkedPage) {
      const container = await graph.post<{ id: string; uri?: string }>(`${acc.externalId}/media`, acc.token, { ...params, upload_type: "resumable" });
      await graph.ruploadVideo(container.id, acc.token, await mediaBlob(m), container.uri);
      return container.id;
    }
    const container = await graph.post<{ id: string }>(`${acc.externalId}/media`, acc.token, { ...params, video_url: await publicMediaUrl(m, temps, null) });
    return container.id;
  };

  try {
    const [first] = c.media;
    if (c.postType === "STORY") {
      if (!first) throw new Error("A Story needs a photo or video.");
      if (first.kind === "VIDEO") {
        containerId = await videoContainer(first, { media_type: "STORIES" });
        await waitForContainer(acc, containerId, 60, 5000);
      } else {
        const container = await graph.post<{ id: string }>(`${acc.externalId}/media`, acc.token, {
          media_type: "STORIES",
          image_url: await imageUrlFor(first),
        });
        containerId = container.id;
        await waitForContainer(acc, containerId, 15, 2000);
      }
    } else if (c.media.length > 1) {
      const children: string[] = [];
      for (const m of c.media) {
        const child = await graph.post<{ id: string }>(`${acc.externalId}/media`, acc.token, {
          image_url: await imageUrlFor(m),
          is_carousel_item: true,
          alt_text: o.altText,
        });
        children.push(child.id);
      }
      for (const id of children) await waitForContainer(acc, id, 15, 2000);
      const parent = await graph.post<{ id: string }>(`${acc.externalId}/media`, acc.token, {
        media_type: "CAROUSEL",
        children: children.join(","),
        caption,
        collaborators: igCollaborators(o),
      });
      containerId = parent.id;
      await waitForContainer(acc, containerId, 15, 2000);
    } else if (first?.kind === "VIDEO") {
      containerId = await videoContainer(first, {
        media_type: "REELS",
        caption,
        share_to_feed: o.shareToFeed ?? true,
        thumb_offset: o.thumbOffsetMs,
        audio_name: o.audioName,
        collaborators: igCollaborators(o),
      });
      await waitForContainer(acc, containerId, 60, 5000); // videos can take a few minutes
    } else {
      const imageUrl = first ? await imageUrlFor(first) : c.imageUrl;
      if (!imageUrl) throw new Error("Instagram needs a photo or video.");
      const container = await graph.post<{ id: string }>(`${acc.externalId}/media`, acc.token, {
        image_url: imageUrl,
        caption,
        alt_text: o.altText,
        collaborators: igCollaborators(o),
      });
      containerId = container.id;
      await waitForContainer(acc, containerId, 15, 2000);
    }

    const media = await graph.post<{ id: string }>(`${acc.externalId}/media_publish`, acc.token, { creation_id: containerId });
    return {
      externalId: media.id,
      permalink: c.postType === "STORY" ? null : await permalinkFor(media.id, acc.token, "permalink"),
    };
  } finally {
    for (const t of temps) await graph.del(t.id, t.token).catch(() => {});
  }
}

// ─── Threads ─────────────────────────────────────────────────────────────

async function publishToThreads(acc: OwnedAccount, c: Content): Promise<Result> {
  const temps: { id: string; token: string }[] = [];
  try {
    if (c.media.some((m) => m.kind === "VIDEO")) {
      // Threads fetches videos by URL; that needs the public base.
      const [v] = c.media;
      return await publishThread(acc.externalId, acc.token, {
        text: c.message,
        imageUrls: [],
        videoUrl: await publicMediaUrl(v, temps, null),
      });
    }
    let imageUrls: string[] = c.imageUrl ? [c.imageUrl] : [];
    if (c.media.length) {
      const page = await anyUserPage(acc.userId);
      imageUrls = [];
      for (const m of c.media) imageUrls.push(await publicMediaUrl(m, temps, page));
    }
    const text = imageUrls.length && c.link ? [c.message, c.link].filter(Boolean).join("\n\n") : c.message;
    return await publishThread(acc.externalId, acc.token, {
      text,
      link: imageUrls.length ? null : c.link,
      imageUrls,
    });
  } finally {
    for (const t of temps) await graph.del(t.id, t.token).catch(() => {});
  }
}

// ─── YouTube ─────────────────────────────────────────────────────────────

async function publishToYouTube(acc: OwnedAccount, c: Content): Promise<Result> {
  const [video] = c.media;
  if (!video || video.kind !== "VIDEO") throw new Error("YouTube needs a video.");
  const o = c.options;
  const res = await ytUpload(
    acc.token,
    { blob: await mediaBlob(video), mime: video.mime },
    {
      // A Reel goes up as a Short: title from the message with #Shorts added when missing.
      title: youtubeTitleFor(c) || video.originalName.replace(/\.[^.]+$/, "").slice(0, 100),
      description: captionFor("YOUTUBE", rulesInput(c)),
      tags: o.ytTags,
      categoryId: o.ytCategoryId,
      privacyStatus: o.ytPrivacy ?? "public",
      madeForKids: o.ytMadeForKids ?? false,
    },
  );
  return { externalId: res.id, permalink: watchUrl(res.id) };
}

// ─── LinkedIn ────────────────────────────────────────────────────────────

/** Title/description/image for a LinkedIn link post. LinkedIn doesn't scrape links, so we read the page's Open Graph tags. */
async function linkPreview(url: string) {
  const fallback = { title: new URL(url).hostname.replace(/^www\./, ""), description: undefined as string | undefined, image: null as string | null };
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)" },
      redirect: "follow",
    });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return fallback;
    const html = (await res.text()).slice(0, 300_000);
    const meta = (prop: string) =>
      html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, "i"))?.[1] ??
      html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1];
    const decode = (s?: string) =>
      s
        ?.replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .trim();
    const title = decode(meta("og:title") ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]);
    const image = meta("og:image");
    return {
      title: (title || fallback.title).slice(0, 200),
      description: decode(meta("og:description") ?? meta("description"))?.slice(0, 300),
      image: image ? new URL(image, url).toString() : null,
    };
  } catch {
    return fallback;
  }
}

async function remoteImage(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: "follow" });
  const mime = (res.headers.get("content-type") ?? "").split(";")[0];
  if (!res.ok || !/^image\/(jpeg|png|gif)$/.test(mime)) throw new Error("The image URL didn't return a JPEG, PNG or GIF image.");
  const blob = await res.blob();
  if (blob.size > 20 * 1024 * 1024) throw new Error("The image at that URL is too large.");
  return { blob, mime };
}

async function publishToLinkedIn(acc: OwnedAccount, c: Content): Promise<Result> {
  const owner = acc.externalId; // urn:li:person:… or urn:li:organization:…
  const text = captionFor("LINKEDIN", rulesInput(c));
  const alt = c.options.altText?.trim() || undefined;
  let content: LiPostContent | undefined;

  const [first] = c.media;
  if (first?.kind === "VIDEO") {
    const video = await liUploadVideo(acc.token, owner, await mediaBlob(first));
    content = { media: { id: video, title: first.originalName.replace(/\.[^.]+$/, "").slice(0, 200) } };
  } else if (c.media.length > 1) {
    const images: { id: string; altText?: string }[] = [];
    for (const m of c.media) images.push({ id: await liUploadImage(acc.token, owner, await mediaBlob(m), m.mime), altText: alt });
    content = { multiImage: { images } };
  } else if (first) {
    content = { media: { id: await liUploadImage(acc.token, owner, await mediaBlob(first), first.mime), altText: alt } };
  } else if (c.imageUrl) {
    const img = await remoteImage(c.imageUrl);
    content = { media: { id: await liUploadImage(acc.token, owner, img.blob, img.mime), altText: alt } };
  } else if (c.link) {
    const p = await linkPreview(c.link);
    let thumbnail: string | undefined;
    if (p.image) {
      try {
        const img = await remoteImage(p.image);
        thumbnail = await liUploadImage(acc.token, owner, img.blob, img.mime);
      } catch {
        // a link post without a thumbnail is still fine
      }
    }
    content = { article: { source: c.link, title: p.title, ...(p.description ? { description: p.description } : {}), ...(thumbnail ? { thumbnail } : {}) } };
  }

  const urn = await liCreatePost(acc.token, owner, text, content);
  return { externalId: urn, permalink: liPostUrl(urn) };
}

// ─── First comment ───────────────────────────────────────────────────────

async function postFirstComment(acc: OwnedAccount, externalId: string, text: string) {
  if (acc.platform === "THREADS") {
    await publishThread(acc.externalId, acc.token, {
      text,
      imageUrls: [],
      replyToId: externalId,
    });
  } else if (acc.platform === "YOUTUBE") {
    await ytTopLevelComment(acc.token, externalId, text);
  } else if (acc.platform === "LINKEDIN") {
    await liCreateComment(acc.token, acc.externalId, externalId, text);
  } else {
    // Facebook: /{post-id}/comments; Instagram: /{media-id}/comments.
    await graph.post(`${externalId}/comments`, acc.token, { message: text });
  }
}

// ─── Publishing pipeline ─────────────────────────────────────────────────

//
// Publishing is split into small steps so it can run as a durable workflow (src/workflows/publish-post.ts),
// where each step is retried on its own, or directly in one go (publishPost, used by "Publish now").
// Every step is safe to run twice: the platform post ID is saved the moment the platform accepts the
// post, so a retry never publishes a second copy.

export type SendOutcome =
  | { ok: true; externalId: string; alreadySent: boolean }
  | {
      ok: false;
      error: string;
      /** The platform rejected the request without creating anything (rate limit), so trying again later is safe. */ retryable: boolean;
    }
  | { ok: false; skipped: true; error: string };

/** Rate limits mean the platform refused the request, so nothing was created and a later retry is safe. */
function isRateLimited(e: unknown) {
  if (!(e instanceof MetaApiError)) return false;
  return e.status === 429 || [4, 17, 32, 613, 80001, 80002, 80004, 80005, 80006].includes(e.code ?? -1) || /rate limit|too many/i.test(e.message);
}

async function loadPost(postId: string) {
  return prisma.post.findUnique({
    where: { id: postId },
    include: { media: { orderBy: { position: "asc" }, include: { media: true } } },
  });
}

/** Step 1: send the post to its platform. Returns an outcome instead of throwing for platform errors. */
export async function sendPostToPlatform(postId: string): Promise<SendOutcome> {
  const post = await loadPost(postId);
  if (!post) return { ok: false, skipped: true, error: "Post not found" };
  if (post.status === "CANCELLED" || post.status === "DRAFT") return { ok: false, skipped: true, error: `Post is ${post.status.toLowerCase()}` };
  // Already accepted by the platform in an earlier attempt: don't send it again.
  if (post.externalId && (post.status === "PUBLISHING" || post.status === "PUBLISHED")) return { ok: true, externalId: post.externalId, alreadySent: true };

  const acc = await getOwnedAccount(post.userId, post.accountId);
  if (!acc) return { ok: false, skipped: true, error: "Account not found" };

  await prisma.post.update({ where: { id: post.id }, data: { status: "PUBLISHING", attempts: { increment: 1 } } });

  try {
    if (acc.status !== "ACTIVE") throw new Error(`Account is ${acc.status.toLowerCase()}. Reconnect it first.`);
    const content: Content = {
      message: post.message,
      link: post.link,
      imageUrl: post.imageUrl,
      media: post.media.map((pm) => pm.media),
      postType: post.postType,
      options: (post.options as PostOptions | null) ?? {},
    };

    // Re-check the rules at publish time (the account or media may have changed since scheduling).
    const blocking = validateForPlatform(acc.platform, rulesInput(content)).filter((i) => i.level !== "warning");
    if (blocking.length) throw new Error(blocking.map((i) => i.message).join(" "));

    const result =
      acc.platform === "FACEBOOK"
        ? await publishToFacebook(acc, content)
        : acc.platform === "THREADS"
          ? await publishToThreads(acc, content)
          : acc.platform === "YOUTUBE"
            ? await publishToYouTube(acc, content)
            : acc.platform === "LINKEDIN"
              ? await publishToLinkedIn(acc, content)
              : await publishToInstagram(acc, content);

    // Save the platform ID immediately so a retry of any later step can't publish twice.
    await prisma.post.update({ where: { id: post.id }, data: { externalId: result.externalId, permalink: result.permalink } });
    return { ok: true, externalId: result.externalId, alreadySent: false };
  } catch (e) {
    await recordAccountError(acc.id, e);
    return { ok: false, error: errorMessage(e), retryable: isRateLimited(e) };
  }
}

/** Step 2: add the first comment, if any. A failure is returned as a warning; it never undoes the post. */
export async function addFirstComment(postId: string): Promise<string | null> {
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post?.externalId || post.postType === "STORY") return null;
  const text = ((post.options as PostOptions | null) ?? {}).firstComment?.trim();
  if (!text) return null;
  const acc = await getOwnedAccount(post.userId, post.accountId);
  if (!acc) return null;
  try {
    await postFirstComment(acc, post.externalId, text);
    return null;
  } catch (e) {
    return `Published, but the first comment couldn't be added: ${errorMessage(e)}`;
  }
}

/** Step 3: mark the post published and log it. */
export async function markPublished(postId: string, warning: string | null) {
  const post = await prisma.post.findUnique({ where: { id: postId }, include: { _count: { select: { media: true } } } });
  if (!post || post.status === "PUBLISHED") return;
  await prisma.post.update({
    where: { id: postId },
    data: { status: "PUBLISHED", publishedAt: new Date(), lastCheckedAt: new Date(), removedAt: null, error: warning },
  });
  await logActivity({
    userId: post.userId,
    accountId: post.accountId,
    action: ACTIONS.POST_PUBLISH,
    detail: `${post.postType !== "FEED" ? `[${post.postType.toLowerCase()}] ` : ""}${post.message.slice(0, 130) || `${post._count.media} media item(s)`}`,
  });
  await emitPostEvent(postId, "post.published");
  await queueAutoStory(postId);
}

/**
 * "Also share as a Story": after a Facebook/Instagram post or Reel is published, queue a Story with its first
 * photo/video on the same account. It's a normal scheduled post (due now), so the scheduler publishes it within
 * a minute, with retries, and it shows in Posts. Never breaks the original post.
 */
async function queueAutoStory(postId: string) {
  try {
    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { account: { select: { platform: true } }, media: { orderBy: { position: "asc" }, take: 1, include: { media: true } } },
    });
    if (!post || post.postType === "STORY" || !((post.options as PostOptions | null) ?? {}).autoStory) return;
    const first = post.media[0]?.media;
    const problem = autoStoryProblem(post.account.platform, { media: first ? [first] : [], postType: post.postType });
    if (problem) {
      await logActivity({ userId: post.userId, accountId: post.accountId, action: ACTIONS.POST_PUBLISH, detail: `Story not shared: ${problem}`, success: false });
      return;
    }
    // Only once per post, even if this step runs again.
    const marker = { storyOf: post.id };
    const existing = await prisma.post.findFirst({ where: { accountId: post.accountId, batchId: post.batchId, postType: "STORY", options: { equals: marker } } });
    if (existing) return;
    await prisma.post.create({
      data: {
        userId: post.userId,
        accountId: post.accountId,
        batchId: post.batchId,
        message: "",
        postType: "STORY",
        options: marker,
        media: { create: [{ mediaId: first!.id, position: 0 }] },
        status: "SCHEDULED",
        scheduledAt: new Date(),
      },
    });
  } catch (e) {
    console.warn("[publish] auto story", errorMessage(e));
  }
}

/** Or: mark the post failed and log why. */
export async function markFailed(postId: string, error: string) {
  const post = await prisma.post.findUnique({ where: { id: postId } });
  if (!post || post.status === "PUBLISHED" || post.status === "CANCELLED") return;
  await prisma.post.update({ where: { id: postId }, data: { status: "FAILED", error } });
  await logActivity({ userId: post.userId, accountId: post.accountId, action: ACTIONS.POST_PUBLISH, detail: error, success: false });
  await emitPostEvent(postId, "post.failed");
}

/** Tells event-triggered automations about a published/failed post. Never blocks or breaks publishing. */
async function emitPostEvent(postId: string, event: "post.published" | "post.failed") {
  try {
    const { fireEvent, postEventData } = await import("@/lib/automation/engine");
    const ev = await postEventData(postId);
    if (ev) await fireEvent(ev.userId, event, ev.data, ev.sourceAutomationId);
  } catch (e) {
    console.warn("[automation] event", event, errorMessage(e));
  }
}

/** Publishes a stored Post now, in one go. Marks it PUBLISHED or FAILED and logs the activity. */
export async function publishPost(postId: string) {
  const sent = await sendPostToPlatform(postId);
  if (!sent.ok) {
    if (!("skipped" in sent)) await markFailed(postId, sent.error);
    return;
  }
  await markPublished(postId, await addFirstComment(postId));
}

/** Starts the durable publishing workflow for a post; falls back to publishing directly if Workflow isn't available. */
async function publishDurably(postId: string) {
  if (process.env.PUBLISH_WORKFLOW !== "off") {
    try {
      const [{ start }, { publishPostWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/publish-post")]);
      await start(publishPostWorkflow, [postId]);
      return;
    } catch (e) {
      console.warn("[publish] workflow unavailable, publishing directly:", errorMessage(e));
    }
  }
  await publishPost(postId);
}

let running = false;

/** Publishes every SCHEDULED post whose time has come. Safe to call concurrently. */
export async function processDuePosts(limit = 20) {
  if (running) return { processed: 0 };
  running = true;
  try {
    const due = await prisma.post.findMany({
      where: { status: "SCHEDULED", scheduledAt: { lte: new Date() } },
      orderBy: { scheduledAt: "asc" },
      take: limit,
      select: { id: true },
    });
    let processed = 0;
    for (const { id } of due) {
      // Claim atomically so two workers never publish the same post.
      const claimed = await prisma.post.updateMany({
        where: { id, status: "SCHEDULED" },
        data: { status: "PUBLISHING" },
      });
      if (claimed.count === 0) continue;
      await publishDurably(id);
      processed++;
    }
    return { processed };
  } finally {
    running = false;
  }
}

// ─── Detect posts deleted outside the app ────────────────────────────────

export type CheckResult = { checked: number; removed: number; failed: number };

/**
 * Confirms each published post still exists on Facebook/Instagram. Posts deleted from the
 * Facebook/Instagram app are marked REMOVED with an explanation.
 */
export async function checkPublishedPosts(
  opts: {
    userId?: string;
    accountId?: string;
    limit?: number;
    olderThanMs?: number;
  } = {},
): Promise<CheckResult> {
  const staleBefore = new Date(Date.now() - (opts.olderThanMs ?? 0));
  const posts = await prisma.post.findMany({
    where: {
      status: "PUBLISHED",
      externalId: { not: null },
      account: { status: "ACTIVE" },
      ...(opts.userId ? { userId: opts.userId } : {}),
      ...(opts.accountId ? { accountId: opts.accountId } : {}),
      OR: [{ lastCheckedAt: null }, { lastCheckedAt: { lt: staleBefore } }],
    },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
    take: opts.limit ?? 100,
    select: {
      id: true,
      userId: true,
      accountId: true,
      externalId: true,
      message: true,
    },
  });

  const accounts = new Map<string, OwnedAccount | null>();
  const readable = new Map<string, Promise<boolean>>();
  const result: CheckResult = { checked: 0, removed: 0, failed: 0 };

  // Can this token still read the account's content? (Distinguishes "deleted" from "no permission".)
  const canRead = (acc: OwnedAccount) => {
    if (!readable.has(acc.id)) {
      const path =
        acc.platform === "FACEBOOK"
          ? `${acc.externalId}/published_posts`
          : acc.platform === "THREADS"
            ? `${acc.externalId}/threads`
            : `${acc.externalId}/media`;
      const read =
        acc.platform === "THREADS" ? threads.get(path, acc.token, { fields: "id", limit: 1 }) : graph.get(path, acc.token, { fields: "id", limit: 1 });
      readable.set(
        acc.id,
        read.then(
          () => true,
          () => false,
        ),
      );
    }
    return readable.get(acc.id)!;
  };

  // Small concurrency so large accounts don't hit rate limits.
  const queue = [...posts];
  async function worker() {
    for (let p = queue.shift(); p; p = queue.shift()) {
      if (!accounts.has(p.accountId)) accounts.set(p.accountId, await getOwnedAccount(p.userId, p.accountId));
      const acc = accounts.get(p.accountId);
      if (!acc || acc.status !== "ACTIVE") continue;
      try {
        if (acc.platform === "THREADS") await threads.get(p.externalId!, acc.token, { fields: "id" });
        else if (acc.platform === "YOUTUBE") await videoById(p.externalId!, acc.token);
        else if (acc.platform === "LINKEDIN") {
          // Member posts can't be read back (LinkedIn closed r_member_social); only company Page posts are checked.
          if (liIsOrg(acc.externalId)) await liGetPost(acc.token, p.externalId!);
        } else await graph.get(p.externalId!, acc.token, { fields: "id" });
        await prisma.post.update({
          where: { id: p.id },
          data: { lastCheckedAt: new Date() },
        });
        result.checked++;
      } catch (e) {
        if (isNotFound(e) || (isPossiblyMissing(e) && (await canRead(acc)))) {
          const where = {
            FACEBOOK: "Facebook",
            INSTAGRAM: "Instagram",
            THREADS: "Threads",
            YOUTUBE: "YouTube",
            LINKEDIN: "LinkedIn",
          }[acc.platform];
          await prisma.post.update({
            where: { id: p.id },
            data: {
              status: "REMOVED",
              removedAt: new Date(),
              lastCheckedAt: new Date(),
              error: `This post no longer exists on ${where}. It was deleted outside SocialMediaSyncHub (for example in the ${where} app).`,
            },
          });
          await logActivity({
            userId: p.userId,
            accountId: acc.id,
            action: ACTIONS.POST_REMOVED_EXTERNAL,
            detail: p.message.slice(0, 140),
            success: false,
          });
          result.removed++;
          result.checked++;
        } else {
          result.failed++;
          await recordAccountError(acc.id, e);
          if (e instanceof MetaApiError && e.isAuthError) accounts.set(p.accountId, null);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return result;
}
