import "server-only";
import type { LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { AI_PROVIDERS, CREATIVITY, isTextModel, type AiTask, type ProviderId } from "./ai-catalog";
import { FAL_VIDEO_MODELS } from "./video/catalog";

/**
 * Resolves which model to use for a user and task: their own provider key + model when they picked one,
 * otherwise the built-in free model through Vercel AI Gateway. Also supplies their brand voice.
 */

export const DEFAULT_BUILTIN = process.env.AI_GATEWAY_MODEL || "nvidia/nemotron-3.5-lightning-free";
const GATEWAY_FALLBACKS = (process.env.AI_GATEWAY_FALLBACK_MODELS ?? "alibaba/qwen3.7-flash,openai/gpt-oss-120b")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export type ResolvedModel = {
  model: LanguageModel;
  label: string;
  /** Built-in gateway models get fallbacks and reasoning "none" (copywriting doesn't need hidden thinking). */
  builtin: boolean;
  providerOptions?: Record<string, Record<string, unknown>>;
  temperature?: number;
  brandVoice: string | null;
};

/** Rejects non-https and private hosts for custom base URLs (the server calls them). */
export function safeBaseUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("Enter a valid base URL, e.g. https://api.example.com/v1");
  }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:") throw new Error("The base URL must use https://");
  if (
    h === "localhost" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.startsWith("[") ||
    h.endsWith(".internal")
  ) {
    throw new Error("Private or local addresses can't be used.");
  }
  return u.toString().replace(/\/$/, "");
}

/** A model instance for a provider key. */
export function modelFor(provider: ProviderId, apiKey: string, modelId: string, baseUrl?: string | null): LanguageModel {
  switch (provider) {
    case "openai":
      return createOpenAI({ apiKey })(modelId);
    case "anthropic":
      return createAnthropic({ apiKey })(modelId);
    case "google":
      return createGoogle({ apiKey })(modelId);
    default: {
      const base = provider === "custom" ? safeBaseUrl(baseUrl ?? "") : AI_PROVIDERS.find((p) => p.id === provider)?.baseURL;
      if (!base) throw new Error("Unknown AI provider.");
      return createOpenAICompatible({
        name: provider,
        baseURL: base,
        apiKey,
        headers: provider === "openrouter" ? { "X-Title": "SocialMediaSyncHub" } : undefined,
      })(modelId);
    }
  }
}

export async function resolveModel(userId: string, task: AiTask, overrideRef?: string): Promise<ResolvedModel> {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const ref = overrideRef ?? (task === "writing" ? pref?.writingModel : task === "replies" ? pref?.replyModel : pref?.clipModel) ?? "builtin";
  const temperature = CREATIVITY.find((c) => c.id === pref?.creativity)?.temperature;
  const brandVoice = pref?.brandVoice?.trim() || null;

  if (ref.startsWith("key:")) {
    const [, keyId, ...rest] = ref.split(":");
    const modelId = rest.join(":");
    const key = await prisma.aiProviderKey.findFirst({ where: { id: keyId, userId } });
    if (key && modelId) {
      return {
        model: modelFor(key.provider as ProviderId, decrypt(key.keyEnc), modelId, key.baseUrl),
        label: `${modelId} (${key.name})`,
        builtin: false,
        temperature,
        brandVoice,
      };
    }
    // The key was deleted: fall back to the built-in model instead of failing.
  }
  const modelId = ref.startsWith("gateway:") ? ref.slice(8) : DEFAULT_BUILTIN;
  const fallbacks = GATEWAY_FALLBACKS.filter((m) => m !== modelId);
  return {
    model: modelId,
    label: `${modelId} (built-in)`,
    builtin: true,
    providerOptions: { gateway: { user: userId, ...(fallbacks.length ? { models: fallbacks } : {}) } },
    temperature,
    brandVoice,
  };
}

/**
 * Text models to try for a task, best guess first: the chosen model, models that already worked for this user,
 * two quick general models from every other connected key, then the built-in gateway model.
 */
export async function textCandidates(userId: string, task: AiTask, overrideRef?: string) {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const pinned = overrideRef ?? (task === "writing" ? pref?.writingModel : task === "replies" ? pref?.replyModel : pref?.clipModel) ?? "builtin";
  const keys = await prisma.aiProviderKey.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });
  const worked = new Set(
    (
      await Promise.resolve()
        .then(() => prisma.modelHealth.findMany({ where: { userId, kind: "text", successes: { gt: 0 } }, select: { ref: true } }))
        .catch(() => [] as { ref: string }[])
    ).map((r) => r.ref),
  );
  const out: { ref: string; keyId?: string; label: string }[] = [
    { ref: pinned, keyId: pinned.startsWith("key:") ? pinned.split(":")[1] : undefined, label: refLabel(pinned) },
  ];
  for (const k of keys) {
    if (AI_PROVIDERS.find((p) => p.id === k.provider)?.media) continue;
    const models = ((k.models as string[] | null) ?? []).filter(isTextModel);
    const known = models.filter((m) => worked.has(`key:${k.id}:${m}`));
    // Fast general-purpose models first; skip previews, dated snapshots and specialised variants.
    const general = models.filter((m) => !/preview|exp|\d{4}-\d{2}-\d{2}|vision|code|search|thinking|instruct-?\d|-\d{3,}$/i.test(m));
    const quick = [...general.filter((m) => /flash|mini|haiku|lite|turbo|small|instant|fast/i.test(m)), ...general].slice(0, 2);
    for (const m of [...known, ...quick]) out.push({ ref: `key:${k.id}:${m}`, keyId: k.id, label: m });
  }
  out.push({ ref: "builtin", label: `${DEFAULT_BUILTIN} (built-in)` });
  return { pinned, candidates: out };
}

const refLabel = (ref: string) =>
  ref.startsWith("key:") ? ref.split(":").slice(2).join(":") : ref.startsWith("gateway:") ? ref.slice(8) : `${DEFAULT_BUILTIN} (built-in)`;

/** Adds the user's brand voice to a system prompt. */
export const withBrandVoice = (system: string, brandVoice: string | null) =>
  brandVoice ? `${system}\n\nAbout the business and its voice (follow this; never contradict it):\n"""\n${brandVoice.slice(0, 3000)}\n"""` : system;

// ─── Listing and testing provider keys ───────────────────────────────────

type ModelList = { data?: { id: string; supported_generation_methods?: string[] }[]; models?: { name: string; supportedGenerationMethods?: string[] }[] };

/** Fetches the models a key can use, straight from the provider (also proves the key works). */
export async function listProviderModels(provider: ProviderId, apiKey: string, baseUrl?: string | null): Promise<string[]> {
  let url: string;
  let headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` };
  if (provider === "anthropic") {
    url = "https://api.anthropic.com/v1/models?limit=1000";
    headers = { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  } else if (provider === "google") {
    url = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";
    headers = { "x-goog-api-key": apiKey };
  } else if (provider === "openai") {
    url = "https://api.openai.com/v1/models";
  } else if (provider === "fal") {
    // fal.ai has no simple key-check endpoint; the key is checked on first use.
    if (!/^[\w-]+:[\w-]+$/.test(apiKey.trim())) throw new Error('A fal.ai key looks like "key-id:secret".');
    return [...FAL_VIDEO_MODELS];
  } else if (provider === "elevenlabs") {
    const res = await apiFetch("ElevenLabs", "https://api.elevenlabs.io/v1/models", { headers: { "xi-api-key": apiKey } });
    if (!res.ok) throw new Error(res.status === 401 ? "ElevenLabs rejected this API key." : `ElevenLabs answered ${res.status}.`);
    const list = (await res.json().catch(() => [])) as { model_id: string; can_do_text_to_speech?: boolean }[];
    return [...list.filter((m) => m.can_do_text_to_speech !== false).map((m) => m.model_id), "eleven_sound_effects"].sort();
  } else if (provider === "pexels") {
    const res = await apiFetch("Pexels", "https://api.pexels.com/videos/popular?per_page=1", { headers: { Authorization: apiKey } });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "Pexels rejected this API key." : `Pexels answered ${res.status}.`);
    return ["pexels-stock"];
  } else if (provider === "pixabay") {
    const res = await apiFetch("Pixabay", `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=nature&per_page=3`, {});
    if (!res.ok) throw new Error(res.status === 400 || res.status === 401 ? "Pixabay rejected this API key." : `Pixabay answered ${res.status}.`);
    return ["pixabay-stock"];
  } else if (provider === "unsplash") {
    const res = await apiFetch("Unsplash", "https://api.unsplash.com/photos?per_page=1", { headers: { Authorization: `Client-ID ${apiKey.trim()}`, "Accept-Version": "v1" } });
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "Unsplash rejected this Access Key." : `Unsplash answered ${res.status}.`);
    return ["unsplash-stock"];
  } else {
    const base = provider === "custom" ? safeBaseUrl(baseUrl ?? "") : AI_PROVIDERS.find((p) => p.id === provider)?.baseURL;
    if (!base) throw new Error("Unknown AI provider.");
    url = `${base}/models`;
  }
  const res = await apiFetch(provider, url, { headers });
  const body = (await res.json().catch(() => ({}))) as ModelList & { error?: { message?: string } | string };
  if (!res.ok) {
    const msg = typeof body.error === "string" ? body.error : body.error?.message;
    throw new Error(
      res.status === 401 || res.status === 403
        ? "The provider rejected this API key."
        : `The provider answered ${res.status}${msg ? `: ${msg.slice(0, 160)}` : ""}.`,
    );
  }
  let ids: string[];
  if (provider === "google") {
    // generateContent: text, image and voice models; predict: Imagen image models; predictLongRunning: Veo video models.
    ids = (body.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.some((g) => g === "generateContent" || g === "predictLongRunning" || g === "predict"))
      .map((m) => m.name.replace(/^models\//, ""));
  } else {
    ids = (body.data ?? []).map((m) => m.id);
  }
  // Keep every model; the settings page filters text / image / voice models per job (see ai-catalog).
  return [...new Set(ids.filter(Boolean))].sort().slice(0, 600);
}
