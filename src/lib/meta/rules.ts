// Platform rules shared by the composer (live hints) and the server (enforcement).
// Keep this file free of server-only imports.

export const UPLOAD_LIMITS = {
  imageMaxBytes: 8 * 1024 * 1024, // Instagram's limit; Facebook allows more
  videoMaxBytes: 200 * 1024 * 1024,
  userQuotaBytes: 2 * 1024 * 1024 * 1024,
  imageMinSide: 200,
  imageMaxSide: 8000,
  imageMimes: ["image/jpeg", "image/png", "image/gif"],
  videoMimes: ["video/mp4", "video/quicktime"],
  /** Story audio for Video Studio (stored like a video, played with <audio>/<video>). */
  audioMimes: ["audio/mpeg", "audio/mp4", "audio/x-m4a", "audio/wav", "audio/x-wav", "audio/ogg"],
};

export const CAROUSEL_MAX = 10;

export const PLATFORM_LIMITS = {
  FACEBOOK: { textMax: 63206, videoMaxSeconds: 240 * 60 },
  INSTAGRAM: {
    captionMax: 2200,
    hashtagMax: 30,
    mentionMax: 20,
    imageRatioMin: 4 / 5, // 0.8 (portrait)
    imageRatioMax: 1.91, // landscape
    imageMinWidth: 320,
    reelMinSeconds: 3,
    reelMaxSeconds: 15 * 60,
  },
  THREADS: { textMax: 500, linkMax: 5, carouselMax: 20 },
  YOUTUBE: {
    titleMax: 100,
    descriptionMax: 5000,
    tagsMax: 500,
    shortsMaxSeconds: 180,
  },
  LINKEDIN: {
    textMax: 3000,
    imagesMax: 20,
    videoMinSeconds: 3,
    videoMaxSeconds: 30 * 60,
  },
  altTextMax: 1000,
  collaboratorsMax: 3,
  scheduleMinMs: 60 * 1000,
  scheduleMaxMs: 180 * 24 * 60 * 60 * 1000,
};

export type Platform = "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";

export type MediaInfo = {
  kind: "IMAGE" | "VIDEO";
  mime: string;
  size: number;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
};

export type PostType = "FEED" | "REEL" | "STORY";

/** Optional extras from the composer's "Advanced options". */
export type PostOptions = {
  altText?: string;
  firstComment?: string;
  /** Instagram: up to 3 collaborator usernames (without @). */
  collaborators?: string[];
  /** Instagram Reels: also show in the main feed (default true). */
  shareToFeed?: boolean;
  /** Reels: frame used for the cover, in milliseconds from the start. */
  thumbOffsetMs?: number;
  /** Instagram Reels: name for the original audio. */
  audioName?: string;
  /** YouTube: video title (required), privacy, audience declaration, tags, category. */
  ytTitle?: string;
  ytPrivacy?: "public" | "unlisted" | "private";
  ytMadeForKids?: boolean;
  ytTags?: string[];
  ytCategoryId?: string;
  /** Facebook/Instagram: once the post or Reel is published, also share its media as a Story on the same account. */
  autoStory?: boolean;
};

/** Platforms whose API can publish Stories. */
export const STORY_PLATFORMS: Platform[] = ["FACEBOOK", "INSTAGRAM"];

/**
 * Why a published post can't also become a Story on this platform (null = it can). The Story uses the first
 * attached photo or video; video Stories must be 3–60 seconds.
 */
export function autoStoryProblem(platform: Platform, c: Pick<ComposeInput, "media" | "postType">): string | null {
  if (!STORY_PLATFORMS.includes(platform)) return `${platform === "YOUTUBE" ? "YouTube" : platform === "LINKEDIN" ? "LinkedIn" : "Threads"} has no Stories.`;
  if ((c.postType ?? "FEED") === "STORY") return "It's already a Story.";
  const m = c.media?.[0];
  if (!m) return "A Story needs an uploaded photo or video.";
  if (m.kind === "VIDEO" && m.duration != null && (m.duration > 60 || m.duration < 3)) return `Video Stories must be 3–60 seconds (this one is ${Math.round(m.duration)} s).`;
  return null;
}

export const YT_CATEGORIES: [string, string][] = [
  ["22", "People & Blogs"],
  ["27", "Education"],
  ["24", "Entertainment"],
  ["26", "Howto & Style"],
  ["28", "Science & Technology"],
  ["25", "News & Politics"],
  ["10", "Music"],
  ["17", "Sports"],
  ["19", "Travel & Events"],
  ["1", "Film & Animation"],
  ["2", "Autos & Vehicles"],
  ["15", "Pets & Animals"],
  ["20", "Gaming"],
  ["23", "Comedy"],
  ["29", "Nonprofits & Activism"],
];

export const POST_TYPE_LABEL: Record<PostType, string> = {
  FEED: "Post",
  REEL: "Reel",
  STORY: "Story",
};

export type ComposeInput = {
  postType?: PostType;
  options?: PostOptions;
  message: string;
  link?: string;
  imageUrl?: string;
  /** Attached uploads in order. 2+ items = carousel / multi-photo post. */
  media?: MediaInfo[];
};

/** "skip" = this account can't receive this kind of post; it's left out and the rest still publish. */
export type Issue = { level: "error" | "warning" | "skip"; message: string };

/**
 * Why an account can't receive this post at all (so it's skipped instead of blocking the others),
 * or null. These are platform API limits, not things the user can fix in the post.
 */
export function skipReason(platform: Platform, c: ComposeInput): string | null {
  const type = c.postType ?? "FEED";
  const items = c.media ?? [];
  if (platform === "YOUTUBE") {
    if (type === "STORY") return "YouTube can't receive Stories through its API, so YouTube is skipped for this post.";
    if (!(items.length === 1 && items[0].kind === "VIDEO")) {
      return "YouTube's API only accepts videos (text and photo Community posts can't be published by apps), so YouTube is skipped for this post.";
    }
  }
  if (platform === "THREADS" && type === "STORY") return "Threads doesn't have Stories, so Threads is skipped for this post.";
  if (platform === "LINKEDIN" && type === "STORY") return "LinkedIn doesn't have Stories, so LinkedIn is skipped for this post.";
  return null;
}

export function countHashtags(text: string) {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

export function countMentions(text: string) {
  return (text.match(/(^|\s)@[\w.]+/g) ?? []).length;
}

/** The text actually sent: Instagram has no link field, so the link goes into the caption. */
export function captionFor(platform: Platform, c: ComposeInput) {
  if (platform === "THREADS") return c.message; // links go in link_attachment (text posts) or are left in the text
  if (platform === "YOUTUBE") return [c.message, c.link].filter(Boolean).join("\n\n"); // video description
  if (platform === "INSTAGRAM") return [c.message, c.link].filter(Boolean).join("\n\n");
  // LinkedIn: a link alone becomes a link (article) post; with photos/videos the link goes into the text.
  if (platform === "LINKEDIN") return c.media?.length || c.imageUrl ? [c.message, c.link].filter(Boolean).join("\n\n") : c.message;
  // Facebook photo/video posts have no link field either.
  if (c.media?.length || c.imageUrl) return [c.message, c.link].filter(Boolean).join("\n\n");
  return c.message;
}

/**
 * The YouTube title actually sent. A Reel goes to YouTube as a Short: without a title of its own it
 * takes the first line of the message, and "#Shorts" is added when missing (all within 100 chars).
 */
export function youtubeTitleFor(c: Pick<ComposeInput, "message" | "postType" | "options">) {
  const max = PLATFORM_LIMITS.YOUTUBE.titleMax;
  let title = (c.options?.ytTitle ?? "").trim();
  if (c.postType !== "REEL") return title;
  if (!title) {
    const line = (c.message ?? "").split("\n").map((l) => l.trim()).find(Boolean) ?? "";
    title = line.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  }
  if (/(^|\s)#shorts(?!\w)/i.test(title)) return title.slice(0, max);
  const tag = " #Shorts";
  if (title.length + tag.length > max) title = title.slice(0, max - tag.length - 1).trimEnd() + "…";
  return (title + tag).trim();
}

export function validateForPlatform(platform: Platform, c: ComposeInput): Issue[] {
  const skip = skipReason(platform, c);
  if (skip) return [{ level: "skip", message: skip }];
  const issues: Issue[] = [];
  const err = (message: string) => issues.push({ level: "error", message });
  const warn = (message: string) => issues.push({ level: "warning", message });
  const text = captionFor(platform, c);
  const items = c.media ?? [];
  const m = items.length === 1 ? items[0] : null;
  const hasMedia = items.length > 0;
  const type = c.postType ?? "FEED";
  const o = c.options ?? {};

  // ── Options that apply everywhere ──
  if (o.altText && o.altText.length > PLATFORM_LIMITS.altTextMax) err(`Alt text can be at most ${PLATFORM_LIMITS.altTextMax} characters.`);
  if (o.firstComment && o.firstComment.length > 2200) err("The first comment can be at most 2,200 characters.");
  if (o.thumbOffsetMs !== undefined && (o.thumbOffsetMs < 0 || (m?.duration && o.thumbOffsetMs > m.duration * 1000))) {
    err("The cover frame time is outside the video.");
  }

  // ── Post type ──
  if (type === "REEL") {
    if (platform === "THREADS") warn("Threads has no Reels; the video is posted as a normal thread.");
    if (!m || m.kind !== "VIDEO") err("A Reel needs exactly one video.");
  }
  if (o.autoStory && type !== "STORY" && STORY_PLATFORMS.includes(platform)) {
    const p = autoStoryProblem(platform, c);
    warn(p ? `Not shared as a Story: ${p}` : "Also shared as a Story after it's published.");
  }
  if (type === "STORY") {
    if (!m) err("A Story needs exactly one photo or video.");
    if (platform === "FACEBOOK" && m?.kind === "VIDEO") warn("Facebook video Stories must be 3–60 seconds.");
    if (c.message.trim() || c.link) warn("Stories don't show a caption or link; only the media is posted.");
    if (o.firstComment) warn("Stories can't have comments; the first comment will be skipped.");
  }

  if (platform === "YOUTUBE") {
    const L = PLATFORM_LIMITS.YOUTUBE;
    const title = youtubeTitleFor(c);
    if (!title || /^#shorts$/i.test(title)) err(type === "REEL" ? "Write a message or add a YouTube title (Advanced options → YouTube)." : "Add a YouTube title (Advanced options → YouTube).");
    if (title.length > L.titleMax) err(`YouTube titles can be at most ${L.titleMax} characters.`);
    if (/[<>]/.test(title)) err("YouTube titles can't contain < or >.");
    const desc = [c.message, c.link].filter(Boolean).join("\n\n");
    if (new TextEncoder().encode(desc).length > L.descriptionMax) err(`YouTube descriptions can be at most ${L.descriptionMax} bytes.`);
    if (/[<>]/.test(desc)) err("YouTube descriptions can't contain < or >.");
    const tagChars = (o.ytTags ?? []).reduce((a, t) => a + t.length + (t.includes(" ") ? 2 : 0), 0) + Math.max(0, (o.ytTags?.length ?? 0) - 1);
    if (tagChars > L.tagsMax) err(`YouTube tags can total at most ${L.tagsMax} characters.`);
    if (o.ytMadeForKids === undefined) warn("Choose whether the video is made for kids (YouTube requires it); defaulting to “No”.");
    if (m?.kind === "VIDEO" && m.duration && m.width && m.height && m.height > m.width && m.duration <= L.shortsMaxSeconds) {
      warn("Vertical and under 3 minutes: YouTube will show this as a Short.");
    }
    if (o.firstComment) warn("A first comment will be added from your channel.");
    return issues;
  }

  if (platform === "LINKEDIN") {
    const L = PLATFORM_LIMITS.LINKEDIN;
    if (!text.trim() && !hasMedia && !c.imageUrl && !c.link) err("Add text, a link or media.");
    if (text.length > L.textMax) err(`Text is ${text.length.toLocaleString()} characters; LinkedIn allows ${L.textMax.toLocaleString()}.`);
    if (items.length > 1 && items.some((i) => i.kind === "VIDEO")) err("LinkedIn posts with several items can only contain photos. Post a video on its own.");
    if (items.length > L.imagesMax) err(`LinkedIn allows at most ${L.imagesMax} photos per post.`);
    if (hasMedia && c.imageUrl) err("Use uploaded files or an image URL, not both.");
    if (m?.kind === "VIDEO" && m.duration != null) {
      if (m.duration < L.videoMinSeconds) err(`Video is ${m.duration.toFixed(1)}s; LinkedIn videos must be at least 3 seconds.`);
      if (m.duration > L.videoMaxSeconds) err("Video is longer than LinkedIn's 30-minute limit.");
    }
    if (m?.kind === "VIDEO" && m.mime !== "video/mp4") warn("LinkedIn prefers MP4 videos; other formats may fail to process.");
    if (type === "REEL") warn("LinkedIn has no Reels; the video is posted as a normal video post.");
    if (c.link && (hasMedia || c.imageUrl)) warn("LinkedIn only shows link previews on posts without photos or videos; the link is added to the text.");
    if (o.collaborators?.length) warn("Collaborators only apply to Instagram.");
    return issues;
  }

  if (platform === "THREADS") {
    const L = PLATFORM_LIMITS.THREADS;
    if (!c.message.trim() && !hasMedia && !c.imageUrl) err("Add text or a photo.");
    if (c.message.length > L.textMax) err(`Text is ${c.message.length} characters; Threads allows ${L.textMax}.`);
    if (items.some((i) => i.kind === "VIDEO")) warn("Threads fetches videos by public link, so this needs PUBLIC_BASE_URL (your domain or a tunnel).");
    if (m?.kind === "VIDEO" && m.duration && m.duration > 300) err("Threads videos can be at most 5 minutes.");
    if (items.length > L.carouselMax) err(`Threads allows at most ${L.carouselMax} photos.`);
    const links = (c.message.match(/https?:\/\/\S+/g) ?? []).length + (c.link ? 1 : 0);
    if (links > L.linkMax) err(`Threads allows at most ${L.linkMax} links per post.`);
    if (c.link && (hasMedia || c.imageUrl)) warn("Threads only shows link previews on text posts; the link will be added as text.");
    if (o.collaborators?.length) warn("Collaborators only apply to Instagram.");
    return issues;
  }

  if (items.length > CAROUSEL_MAX) err(`At most ${CAROUSEL_MAX} items per post.`);
  if (items.length > 1 && items.some((i) => i.kind === "VIDEO")) {
    err("Posts with several items can only contain photos. Post a video on its own.");
  }
  if (hasMedia && c.imageUrl) err("Use uploaded files or an image URL, not both.");
  if (o.collaborators?.length) {
    if (platform === "INSTAGRAM") {
      if (o.collaborators.length > PLATFORM_LIMITS.collaboratorsMax) err(`At most ${PLATFORM_LIMITS.collaboratorsMax} collaborators.`);
      const bad = o.collaborators.filter((u) => !/^[A-Za-z0-9._]{1,30}$/.test(u));
      if (bad.length) err(`Not valid Instagram usernames: ${bad.join(", ")}`);
      if (type === "STORY") err("Stories can't have collaborators.");
    }
  }
  if (type !== "FEED" && items.length > 1) err(`${POST_TYPE_LABEL[type]}s can only have one item.`);

  if (platform === "FACEBOOK") {
    const L = PLATFORM_LIMITS.FACEBOOK;
    if (!text.trim() && !hasMedia && !c.imageUrl) err("Add text, a link or media.");
    if (text.length > L.textMax) err(`Text is ${text.length.toLocaleString()} characters; Facebook allows ${L.textMax.toLocaleString()}.`);
    if (m?.kind === "VIDEO" && m.duration && m.duration > L.videoMaxSeconds) err("Video is longer than Facebook's 240-minute limit.");
    return issues;
  }

  const L = PLATFORM_LIMITS.INSTAGRAM;
  if (!hasMedia && !c.imageUrl) err("Instagram needs a photo or video.");
  if (text.length > L.captionMax)
    err(`Caption is ${text.length.toLocaleString()} characters; Instagram allows ${L.captionMax.toLocaleString()} (including the link).`);
  const tags = countHashtags(text);
  if (tags > L.hashtagMax) err(`${tags} hashtags; Instagram allows ${L.hashtagMax}.`);
  const mentions = countMentions(text);
  if (mentions > L.mentionMax) err(`${mentions} @mentions; Instagram allows ${L.mentionMax}.`);
  if (c.link) warn("Links aren't clickable in Instagram captions.");

  items.forEach((img, idx) => {
    if (img.kind !== "IMAGE") return;
    const which = items.length > 1 ? `Item ${idx + 1}: ` : "";
    if (img.mime === "image/gif") err(`${which}Instagram doesn't support GIFs. Use JPEG or PNG.`);
    if (img.width && img.height) {
      const ratio = img.width / img.height;
      if (ratio < L.imageRatioMin - 0.005 || ratio > L.imageRatioMax + 0.005) {
        err(`${which}Image aspect ratio ${ratio.toFixed(2)} is outside Instagram's range (4:5 to 1.91:1). Crop it first.`);
      }
      if (img.width < L.imageMinWidth) warn(`${which}Image is only ${img.width}px wide; Instagram will upscale it to 320px.`);
    }
  });
  if (items.length > 1) {
    const ratios = items.filter((i) => i.width && i.height).map((i) => (i.width! / i.height!).toFixed(2));
    if (new Set(ratios).size > 1) warn("Instagram crops every carousel item to the first item's aspect ratio.");
  }
  if (m?.kind === "VIDEO") {
    if (m.duration != null) {
      if (m.duration < L.reelMinSeconds) err(`Video is ${m.duration.toFixed(1)}s; Instagram Reels must be at least 3 seconds.`);
      if (m.duration > L.reelMaxSeconds) err("Video is longer than Instagram's 15-minute Reels limit.");
    }
    warn("Videos are published to Instagram as Reels.");
  }
  return issues;
}

export function validateSchedule(iso: string, now = Date.now()): string | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "Pick a date and time";
  if (t < now + PLATFORM_LIMITS.scheduleMinMs) return "Must be at least a minute in the future";
  if (t > now + PLATFORM_LIMITS.scheduleMaxMs) return "Can't schedule more than 6 months ahead";
  return null;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
