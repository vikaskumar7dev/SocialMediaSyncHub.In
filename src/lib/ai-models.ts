import "server-only";
import type { LanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { AI_PROVIDERS, CREATIVITY, type AiTask, type ProviderId } from "./ai-catalog";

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
    ids = (body.models ?? []).filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
  } else {
    ids = (body.data ?? []).map((m) => m.id);
  }
  // Text models only, where the provider mixes in image/audio/embedding models.
  const skip = /embed|whisper|tts|dall-e|moderation|image|audio|realtime|transcribe|speech|rerank|guard/i;
  return [...new Set(ids.filter((id) => id && !skip.test(id)))].sort().slice(0, 500);
}
