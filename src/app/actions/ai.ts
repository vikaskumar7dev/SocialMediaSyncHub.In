"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { decrypt, encrypt } from "@/lib/crypto";
import { errorMessage } from "@/lib/meta/graph";
import { listProviderModels, safeBaseUrl } from "@/lib/ai-models";
import { AI_PROVIDERS, BUILTIN_MODELS, CREATIVITY, type ProviderId } from "@/lib/ai-catalog";
import type { Prisma } from "@/generated/prisma/client";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const PAGE = "/dashboard/ai";

export type AiKeyState = { ok?: boolean; message?: string } | undefined;

/** Adds a provider key after checking it with the provider (listing its models). */
export async function addAiKey(_prev: AiKeyState, formData: FormData): Promise<AiKeyState> {
  const user = await requireUser();
  const provider = s(formData, "provider") as ProviderId;
  const def = AI_PROVIDERS.find((p) => p.id === provider);
  if (!def) return { ok: false, message: "Choose a provider." };
  const apiKey = s(formData, "apiKey");
  if (apiKey.length < 8 || apiKey.length > 500 || /\s/.test(apiKey)) return { ok: false, message: "Paste the full API key." };
  const name = (s(formData, "name") || def.label).slice(0, 120);
  let baseUrl: string | null = null;
  try {
    if (provider === "custom") baseUrl = safeBaseUrl(s(formData, "baseUrl"));
    if ((await prisma.aiProviderKey.count({ where: { userId: user.id } })) >= 20) return { ok: false, message: "You can connect at most 20 keys." };
    const models = await listProviderModels(provider, apiKey, baseUrl);
    if (!models.length) return { ok: false, message: "The key works, but the provider returned no text models." };
    await prisma.aiProviderKey.create({
      data: {
        userId: user.id,
        provider,
        name,
        baseUrl,
        keyEnc: encrypt(apiKey),
        hint: `${apiKey.slice(0, 4)}…${apiKey.slice(-4)}`,
        models: models as Prisma.InputJsonValue,
      },
    });
    revalidatePath(PAGE);
    return { ok: true, message: `Connected ${name}: ${models.length} models available. Pick one below.` };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}

export async function refreshAiModels(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const key = await prisma.aiProviderKey.findFirst({ where: { id: s(formData, "id"), userId: user.id } });
  if (!key) return { ok: false, message: "Key not found." };
  try {
    const models = await listProviderModels(key.provider as ProviderId, decrypt(key.keyEnc), key.baseUrl);
    await prisma.aiProviderKey.update({ where: { id: key.id }, data: { models: models as Prisma.InputJsonValue, lastError: null } });
    // The key works again (e.g. billing was topped up): give its parked models another chance.
    await prisma.modelHealth.updateMany({ where: { userId: user.id, ref: { startsWith: `key:${key.id}:` } }, data: { cooldownUntil: null, streak: 0 } });
    revalidatePath(PAGE);
    return { ok: true, message: `${models.length} models` };
  } catch (e) {
    await prisma.aiProviderKey.update({ where: { id: key.id }, data: { lastError: errorMessage(e) } });
    revalidatePath(PAGE);
    return { ok: false, message: errorMessage(e) };
  }
}

/** Forgets fallback history: one model (ref) or everything. */
export async function resetModelHealth(formData: FormData) {
  const user = await requireUser();
  const ref = s(formData, "ref");
  await prisma.modelHealth.deleteMany({ where: { userId: user.id, ...(ref ? { ref } : {}) } });
  revalidatePath(PAGE);
}

export async function deleteAiKey(formData: FormData) {
  const user = await requireUser();
  const key = await prisma.aiProviderKey.findFirst({ where: { id: s(formData, "id"), userId: user.id } });
  if (!key) return;
  await prisma.aiProviderKey.delete({ where: { id: key.id } });
  await prisma.modelHealth.deleteMany({ where: { userId: user.id, ref: { startsWith: `key:${key.id}:` } } });
  // Tasks that used this key go back to the built-in model.
  const pref = await prisma.aiPreference.findUnique({ where: { userId: user.id } });
  if (pref) {
    const clear = (ref: string | null) => (ref?.startsWith(`key:${key.id}:`) ? null : ref);
    await prisma.aiPreference.update({
      where: { userId: user.id },
      data: { writingModel: clear(pref.writingModel), replyModel: clear(pref.replyModel), clipModel: clear(pref.clipModel) },
    });
  }
  revalidatePath(PAGE);
}

export type PrefState = { ok?: boolean; message?: string } | undefined;

export async function saveAiPreferences(_prev: PrefState, formData: FormData): Promise<PrefState> {
  const user = await requireUser();
  const keys = await prisma.aiProviderKey.findMany({ where: { userId: user.id }, select: { id: true, models: true } });
  const check = (ref: string): string | null => {
    if (!ref || ref === "builtin") return null;
    if (ref.startsWith("gateway:")) return BUILTIN_MODELS.some((m) => m.id === ref.slice(8)) ? ref : null;
    const [, keyId, ...rest] = ref.split(":");
    const key = keys.find((k) => k.id === keyId);
    const model = rest.join(":");
    if (!key || !model || model.length > 200) throw new Error("A chosen model is no longer available. Pick it again.");
    return ref;
  };
  const checkMedia = (ref: string, kind: "image" | "voice"): string | null => {
    if (!ref) return null;
    const [, keyId, ...rest] = ref.split(":");
    const key = keys.find((k) => k.id === keyId);
    const model = rest.join(":");
    if (!ref.startsWith("key:") || !key || !model) throw new Error(`The chosen ${kind} model is no longer available.`);
    return ref;
  };
  try {
    const creativity = s(formData, "creativity");
    const brandVoice = s(formData, "brandVoice").slice(0, 3000) || null;
    const data = {
      writingModel: check(s(formData, "writingModel")),
      replyModel: check(s(formData, "replyModel")),
      clipModel: check(s(formData, "clipModel")),
      creativity: CREATIVITY.some((c) => c.id === creativity) ? creativity : "balanced",
      brandVoice,
      imageModel: s(formData, "imageModel") === "none" ? "none" : checkMedia(s(formData, "imageModel"), "image"),
      voiceModel: s(formData, "voiceModel") === "espeak" ? "espeak" : checkMedia(s(formData, "voiceModel"), "voice"),
      voiceName: /^[A-Za-z0-9]{2,40}$/.test(s(formData, "voiceName")) ? s(formData, "voiceName") : null,
    };
    await prisma.aiPreference.upsert({ where: { userId: user.id }, create: { userId: user.id, ...data }, update: data });
    revalidatePath(PAGE);
    return { ok: true, message: "Saved. All AI features use these settings now." };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}
