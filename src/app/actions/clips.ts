"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { startClipJob } from "@/lib/clips/engine";
import { removeYoutubeCookies, saveYoutubeCookies } from "@/lib/clips/cookies";
import { ASPECTS, FRAMINGS, type ClipOptions } from "@/lib/clips/types";
import type { Prisma } from "@/generated/prisma/client";
import type { YtChannelHit } from "@/lib/clips/sources";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string, min: number, max: number, def: number) => {
  const v = Number(fd.get(k));
  return Number.isFinite(v) ? Math.max(min, Math.min(max, Math.round(v))) : def;
};

export type ClipFormState = { ok?: boolean; error?: string; id?: string } | undefined;

export async function createClipJob(_prev: ClipFormState, formData: FormData): Promise<ClipFormState> {
  const user = await requireUser();
  const url = s(formData, "url");
  const mediaId = s(formData, "mediaId");
  if (!url && !mediaId) return { ok: false, error: "Upload a video or paste a video link." };

  let title = s(formData, "title").slice(0, 200);
  if (mediaId) {
    const media = await prisma.media.findFirst({ where: { id: mediaId, userId: user.id } });
    if (!media || media.kind !== "VIDEO") return { ok: false, error: "Choose a video (not a photo)." };
    title ||= media.originalName.replace(/\.[^.]+$/, "");
  } else {
    if (!/^https?:\/\//i.test(url) || url.length > 2000) return { ok: false, error: "Enter a video link starting with http:// or https://" };
    // Downloading from other sites is the user's call; make sure they confirm the rights.
    if (s(formData, "rights") !== "1") return { ok: false, error: "Confirm that you own this video or have permission to use it." };
    let file = new URL(url).pathname.split("/").pop() || "Video";
    try {
      file = decodeURIComponent(file);
    } catch {}
    title ||= file.replace(/\.[^.]+$/, "").slice(0, 200) || "Video";
  }

  const minSeconds = n(formData, "minSeconds", 5, 170, 20);
  const options: ClipOptions = {
    count: n(formData, "count", 1, 10, 5),
    minSeconds,
    maxSeconds: Math.max(minSeconds + 5, n(formData, "maxSeconds", 10, 180, 60)),
    aspect: (ASPECTS.find((a) => a.id === s(formData, "aspect"))?.id ?? "9:16") as ClipOptions["aspect"],
    captions: s(formData, "captions") !== "0",
    framing: (FRAMINGS.find((f) => f.id === s(formData, "framing"))?.id ?? "auto") as ClipOptions["framing"],
    hookText: s(formData, "hookText") !== "0",
    focus: s(formData, "focus").slice(0, 300) || undefined,
    liveMinutes: n(formData, "liveMinutes", 1, 30, 10),
  };

  const running = await prisma.clipJob.count({ where: { userId: user.id, status: { notIn: ["DONE", "FAILED"] } } });
  if (running >= 3) return { ok: false, error: "You already have 3 videos being clipped. Wait for one to finish." };

  try {
    const job = await prisma.clipJob.create({
      data: { userId: user.id, title, sourceUrl: mediaId ? null : url, sourceMediaId: mediaId || null, options: options as unknown as Prisma.InputJsonValue },
    });
    await startClipJob(job.id);
    revalidatePath("/dashboard/clips");
    return { ok: true, id: job.id };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

export async function deleteClipJob(formData: FormData) {
  const user = await requireUser();
  await prisma.clipJob.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/clips");
}

// ─── Followed streaming channels ─────────────────────────────────────────

export type ChannelState = { ok?: boolean; message?: string; choices?: YtChannelHit[] } | undefined;

export async function followChannel(_prev: ChannelState, formData: FormData): Promise<ChannelState> {
  const user = await requireUser();
  const platform = s(formData, "platform");
  const input = s(formData, "channel").slice(0, 200);
  if (!input && !s(formData, "pick")) return { ok: false, message: "Enter a channel." };
  if ((await prisma.streamChannel.count({ where: { userId: user.id } })) >= 30) return { ok: false, message: "You can follow at most 30 channels." };
  try {
    const { anyGoogleToken, twitchUser, findYoutubeChannels, youtubeAuthHint } = await import("@/lib/clips/sources");
    if (platform === "twitch") {
      const login = input
        .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "")
        .split(/[/?#]/)[0]
        .toLowerCase();
      if (!/^\w{3,25}$/.test(login)) return { ok: false, message: "Enter a Twitch channel name, e.g. shroud or https://twitch.tv/shroud" };
      const u = await twitchUser(login);
      if (!u) return { ok: false, message: `No Twitch channel “${login}”.` };
      await prisma.streamChannel.upsert({
        where: { userId_platform_externalId: { userId: user.id, platform: "twitch", externalId: u.login } },
        create: { userId: user.id, platform: "twitch", externalId: u.login, name: u.display_name, handle: u.login, pictureUrl: u.profile_image_url },
        update: { name: u.display_name, pictureUrl: u.profile_image_url },
      });
      revalidatePath("/dashboard/clips");
      return { ok: true, message: `Following ${u.display_name} on Twitch.` };
    }
    if (platform === "youtube") {
      const token = await anyGoogleToken(user.id);
      if (!token) {
        const expired = await prisma.socialAccount.count({ where: { userId: user.id, platform: "YOUTUBE", status: "EXPIRED" } });
        return {
          ok: false,
          message: expired
            ? "Your YouTube login expired or was revoked. Reconnect YouTube on the Connections page, then search again."
            : "Connect a YouTube channel first (Connections); it's used to read public channels.",
        };
      }
      // A channel picked from the search results comes in as its ID.
      const pick = s(formData, "pick");
      let hits: YtChannelHit[];
      try {
        hits = await findYoutubeChannels(token, /^UC[\w-]{22}$/.test(pick) ? pick : input);
      } catch (e) {
        return { ok: false, message: youtubeAuthHint("YouTube", e) };
      }
      if (!hits.length) return { ok: false, message: `No YouTube channel found for “${input}”. Try its @handle or channel URL.` };
      const ch = /^UC[\w-]{22}$/.test(pick) || (hits[0].exact && hits.length === 1) ? hits[0] : null;
      if (!ch) return { ok: false, message: `Found ${Math.min(6, hits.length)} channels for “${input}”: click the one you meant.`, choices: hits.slice(0, 6) };
      await prisma.streamChannel.upsert({
        where: { userId_platform_externalId: { userId: user.id, platform: "youtube", externalId: ch.id } },
        create: { userId: user.id, platform: "youtube", externalId: ch.id, name: ch.title, handle: ch.handle, pictureUrl: ch.picture },
        update: { name: ch.title, pictureUrl: ch.picture },
      });
      revalidatePath("/dashboard/clips");
      return { ok: true, message: `Following ${ch.title} on YouTube.` };
    }
    return { ok: false, message: "Choose YouTube or Twitch." };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}

export async function unfollowChannel(formData: FormData) {
  const user = await requireUser();
  await prisma.streamChannel.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/clips");
}

export type CookiesState = { ok?: boolean; message?: string } | undefined;

/** Saves a YouTube cookies.txt (uploaded file or pasted text) for signed-in downloads. */
export async function saveYoutubeCookiesAction(_prev: CookiesState, formData: FormData): Promise<CookiesState> {
  const user = await requireUser();
  const file = formData.get("file");
  let raw = s(formData, "text");
  if (file instanceof File && file.size > 0) {
    if (file.size > 2_000_000) return { ok: false, message: "That file is too big for a cookies.txt." };
    raw = await file.text();
  }
  if (!raw) return { ok: false, message: "Choose your cookies.txt file." };
  try {
    await saveYoutubeCookies(user.id, raw);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Couldn't save the cookies." };
  }
  revalidatePath("/dashboard/clips");
  return { ok: true, message: "Saved. YouTube links now download signed in." };
}

export async function removeYoutubeCookiesAction() {
  const user = await requireUser();
  await removeYoutubeCookies(user.id);
  revalidatePath("/dashboard/clips");
}
