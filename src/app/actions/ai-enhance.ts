"use server";

import { requireUser } from "@/lib/dal";
import { rateLimited } from "@/lib/ai";
import { enhancePost, type EnhanceInput, type EnhanceResult } from "@/lib/ai-enhance";
import { errorMessage } from "@/lib/meta/graph";
import type { Platform, PostType } from "@/lib/meta/rules";

const PLATFORMS: Platform[] = ["FACEBOOK", "INSTAGRAM", "THREADS", "YOUTUBE", "LINKEDIN"];
const TYPES: PostType[] = ["FEED", "REEL", "STORY"];
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[\w-]{1,64}$/.test(x)).slice(0, 20) : []);

/** Composer "AI enhance": analyses media + past performance and returns suggestions (never applies them). */
export async function aiEnhancePost(raw: EnhanceInput): Promise<{ ok: true; result: EnhanceResult } | { ok: false; error: string }> {
  const user = await requireUser();
  if (rateLimited(user.id)) return { ok: false, error: "Too many AI requests. Wait a minute and try again." };
  const overrides: EnhanceInput["overrides"] = {};
  for (const p of PLATFORMS) {
    const t = raw?.overrides?.[p];
    if (typeof t === "string" && t.trim()) overrides[p] = t.slice(0, 5000);
  }
  const input: EnhanceInput = {
    message: typeof raw?.message === "string" ? raw.message.slice(0, 5000) : "",
    overrides,
    platforms: (Array.isArray(raw?.platforms) ? raw.platforms : []).filter((p): p is Platform => PLATFORMS.includes(p as Platform)),
    accountIds: ids(raw?.accountIds),
    mediaIds: ids(raw?.mediaIds).slice(0, 10),
    postType: TYPES.includes(raw?.postType) ? raw.postType : "FEED",
  };
  if (!input.message.trim() && !Object.keys(overrides).length && !input.mediaIds.length) {
    return { ok: false, error: "Write a draft or attach a photo/video first." };
  }
  try {
    return { ok: true, result: await enhancePost(user.id, input) };
  } catch (e) {
    return { ok: false, error: errorMessage(e).slice(0, 400) };
  }
}
