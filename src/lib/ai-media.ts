import "server-only";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { getSandbox } from "@/lib/media-sandbox";
import { isImageModel, isVoiceModel } from "./ai-catalog";
import { withFallback, type Candidate } from "./model-health";

/**
 * AI images and voiceovers with the user's own keys:
 *   images: OpenAI Images API (gpt-image / dall-e) or Gemini image models (generateContent → inline image)
 *   voice:  OpenAI speech (tts-1 / gpt-4o-mini-tts), Gemini TTS, or free espeak-ng in the media sandbox
 */

export type Aspect = "9:16" | "1:1" | "4:5" | "16:9";
type KeyRow = { id: string; provider: string; keyEnc: string; models: unknown };

async function pickModel(userId: string, ref: string | null | undefined, test: (provider: string, id: string) => boolean) {
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })) as KeyRow[];
  if (ref === "none") return null; // the user turned this off
  if (ref?.startsWith("key:")) {
    const [, keyId, ...rest] = ref.split(":");
    const key = keys.find((k) => k.id === keyId);
    if (key) return { key, model: rest.join(":") };
  }
  // No explicit choice: first suitable model on a connected key (prefer the newest-looking name).
  for (const key of keys) {
    const models = ((key.models as string[] | null) ?? [])
      .filter((m) => test(key.provider, m))
      .sort()
      .reverse();
    const preferred = models.find((m) => !/preview|\d{4}-\d{2}-\d{2}/.test(m)) ?? models[0];
    if (preferred) return { key, model: preferred };
  }
  return null;
}

export async function imageAvailable(userId: string) {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  return !!(await pickModel(userId, pref?.imageModel, isImageModel));
}

const OPENAI_SIZE: Record<Aspect, string> = { "9:16": "1024x1536", "4:5": "1024x1536", "1:1": "1024x1024", "16:9": "1536x1024" };
const IMAGEN_ASPECT: Record<Aspect, string> = { "9:16": "9:16", "4:5": "3:4", "1:1": "1:1", "16:9": "16:9" };

export type RefImage = { data: Buffer; mime: string };
type ImgPick = { key: KeyRow; model: string };

/** Every image model on every connected key; the user's chosen one is pinned first. */
async function imageCandidates(userId: string): Promise<{ pinned?: string; list: (ImgPick & Candidate)[] }> {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  if (pref?.imageModel === "none") return { list: [] };
  const first = await pickModel(userId, pref?.imageModel, isImageModel);
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })) as KeyRow[];
  const list: (ImgPick & Candidate)[] = [];
  const add = (key: KeyRow, model: string) => list.push({ key, model, ref: `key:${key.id}:${model}`, keyId: key.id, label: model });
  if (first) add(first.key, first.model);
  for (const key of keys) {
    const models = ((key.models as string[] | null) ?? []).filter((m) => isImageModel(key.provider, m)).sort().reverse();
    // Untested order: Gemini image models (they take reference images), then Imagen; stable names before previews.
    const ranked = [...models.filter((m) => !/^imagen/.test(m)), ...models.filter((m) => /^imagen/.test(m))];
    const stable = (m: string) => !/preview|\d{4}-\d{2}-\d{2}/.test(m);
    for (const m of [...ranked.filter(stable), ...ranked.filter((m) => !stable(m))]) add(key, m);
  }
  return { pinned: first ? `key:${first.key.id}:${first.model}` : undefined, list };
}

/**
 * Can any image model work right now? False when there's none, or every one is paused after a billing/auth/quota
 * failure. `reason` explains it per provider, so a render can stop up front instead of quietly using text slides.
 */
export async function imageModelsReady(userId: string): Promise<{ ok: boolean; reason: string }> {
  const { list } = await imageCandidates(userId);
  if (!list.length) return { ok: false, reason: "No image model is connected. Add an OpenAI or Google (Gemini) key under AI → Models & keys." };
  const rows = await prisma.modelHealth
    .findMany({ where: { userId, kind: "image", ref: { in: list.map((c) => c.ref) } }, select: { ref: true, cooldownUntil: true, lastError: true } })
    .catch(() => []);
  const now = Date.now();
  const paused = new Map(rows.filter((r) => (r.cooldownUntil?.getTime() ?? 0) > now).map((r) => [r.ref, r]));
  if (list.some((c) => !paused.has(c.ref))) return { ok: true, reason: "" };
  const byProvider = new Map<string, { error: string; until: number }>();
  for (const c of list) {
    const r = paused.get(c.ref)!;
    if (!byProvider.has(c.key.provider)) byProvider.set(c.key.provider, { error: (r.lastError ?? "").replace(/^\w+:\s*/, ""), until: r.cooldownUntil!.getTime() });
  }
  const hint = (p: string) => (p === "openai" ? "platform.openai.com → Billing" : p === "google" ? "Google AI Studio → set up billing (image models aren't in the free tier)" : "the provider's billing page");
  const lines = [...byProvider].map(([p, v]) => `${p}: ${/credit|quota|billing|exceeded/i.test(v.error) ? "out of credit or quota" : v.error.slice(0, 90)} (${hint(p)})`);
  const soonest = Math.min(...[...byProvider.values()].map((v) => v.until));
  const mins = Math.max(1, Math.round((soonest - now) / 60_000));
  return {
    ok: false,
    reason: `None of your image models can make pictures right now — ${lines.join("; ")}. Add credits, then press "Retry paused models" on the AI page (or wait ~${mins} min), or switch Visuals to Stock footage / Motion graphics.`,
  };
}

/**
 * Generates one image. Returns PNG/JPEG bytes.
 * `refs` are reference images (e.g. a character sheet) so recurring characters look the same in every scene;
 * Gemini image models and gpt-image use them, Imagen ignores them.
 * If a model fails, the next one is tried: models that worked before (fastest first), then untested ones.
 */
export async function generateImage(
  userId: string,
  prompt: string,
  aspect: Aspect = "1:1",
  opts: { refs?: RefImage[] } = {},
): Promise<{ data: Buffer; mime: string; model: string }> {
  const { pinned, list } = await imageCandidates(userId);
  if (!list.length) throw new Error("No image model: connect an OpenAI or Google Gemini key under AI → Models & keys.");
  try {
    const { value } = await withFallback(userId, "image", list, (pick) => imageWith(pick, prompt, aspect, opts.refs ?? []), {
      pinned,
      provider: (p) => p.key.provider,
      max: 8,
    });
    return value;
  } catch (e) {
    throw new Error(`No image model could make the picture. ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function imageWith(pick: ImgPick, prompt: string, aspect: Aspect, refs: RefImage[]) {
  const apiKey = decrypt(pick.key.keyEnc);
  const full = `${prompt.slice(0, 3500)}\n\nNo text, letters or watermarks in the image unless asked.`;

  if (pick.key.provider === "openai") {
    // With reference images gpt-image uses the edits endpoint (images in, new image out).
    const useRefs = refs.length > 0 && pick.model.startsWith("gpt-image");
    let res: Response;
    if (useRefs) {
      const fd = new FormData();
      fd.set("model", pick.model);
      fd.set("prompt", full);
      fd.set("size", OPENAI_SIZE[aspect]);
      refs.slice(0, 4).forEach((r, k) => fd.append("image[]", new Blob([new Uint8Array(r.data)], { type: r.mime }), `ref${k}.${r.mime.includes("jpeg") ? "jpg" : "png"}`));
      res = await apiFetch("OpenAI Images", "https://api.openai.com/v1/images/edits", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: fd }, "upload");
    } else {
      res = await apiFetch(
        "OpenAI Images",
        "https://api.openai.com/v1/images/generations",
        {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: pick.model,
            prompt: full,
            size: OPENAI_SIZE[aspect],
            n: 1,
            ...(pick.model.startsWith("dall-e") ? { response_format: "b64_json" } : {}),
          }),
        },
        "upload",
      );
    }
    const body = (await res.json().catch(() => ({}))) as { data?: { b64_json?: string; url?: string }[]; error?: { message?: string } };
    if (!res.ok) throw new Error(`Image generation failed (${pick.model}): ${body.error?.message ?? res.status}`);
    const item = body.data?.[0];
    if (item?.b64_json) return { data: Buffer.from(item.b64_json, "base64"), mime: "image/png", model: pick.model };
    if (item?.url) {
      const img = await apiFetch("OpenAI Images", item.url);
      return { data: Buffer.from(await img.arrayBuffer()), mime: img.headers.get("content-type") ?? "image/png", model: pick.model };
    }
    throw new Error(`${pick.model} returned no image.`);
  }

  // Google Imagen (predict endpoint).
  if (/^imagen/.test(pick.model)) {
    const res = await apiFetch(
      "Imagen",
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(pick.model)}:predict`,
      {
        method: "POST",
        headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ instances: [{ prompt: full }], parameters: { sampleCount: 1, aspectRatio: IMAGEN_ASPECT[aspect] } }),
      },
      "upload",
    );
    const body = (await res.json().catch(() => ({}))) as { predictions?: { bytesBase64Encoded?: string; mimeType?: string }[]; error?: { message?: string } };
    if (!res.ok) throw new Error(`Image generation failed (${pick.model}): ${body.error?.message ?? res.status}`);
    const p = body.predictions?.find((x) => x.bytesBase64Encoded);
    if (!p?.bytesBase64Encoded) throw new Error(`${pick.model} returned no image (blocked by its safety filter?).`);
    return { data: Buffer.from(p.bytesBase64Encoded, "base64"), mime: p.mimeType ?? "image/png", model: pick.model };
  }

  // Google Gemini image models (accept reference images as inline parts).
  const res = await apiFetch(
    "Gemini",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(pick.model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              ...refs.slice(0, 3).map((r) => ({ inlineData: { mimeType: r.mime, data: r.data.toString("base64") } })),
              { text: refs.length ? `Use the reference image(s) for the characters' look, outfits and art style.\n${full}` : full },
            ],
          },
        ],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } },
      }),
    },
    "upload",
  );
  const body = (await res.json().catch(() => ({}))) as {
    candidates?: { content?: { parts?: { inlineData?: { mimeType: string; data: string } }[] }; finishReason?: string }[];
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`Image generation failed (${pick.model}): ${body.error?.message ?? res.status}`);
  const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData);
  if (!part?.inlineData)
    throw new Error(`${pick.model} returned no image${body.candidates?.[0]?.finishReason ? ` (${body.candidates[0].finishReason})` : ""}.`);
  return { data: Buffer.from(part.inlineData.data, "base64"), mime: part.inlineData.mimeType, model: pick.model };
}

/**
 * Speaks `text` and writes the audio to `outPath` (mp3) inside the media sandbox.
 * Returns false when the user chose no voiceover.
 */
export async function speakToSandbox(userId: string, text: string, outPath: string, override?: "espeak"): Promise<boolean> {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const choice = override ?? pref?.voiceModel ?? "";
  if (!choice) return false;
  const sbx = await getSandbox();
  const run = async (script: string) => {
    const r = await sbx.runCommand({ cmd: "bash", args: ["-c", script] });
    if (r.exitCode !== 0) throw new Error(`Voiceover failed: ${(await r.stderr()).slice(-200)}`);
  };
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

  if (choice === "espeak") {
    await sbx.writeFiles([{ path: `${outPath}.txt`, content: Buffer.from(text) }]);
    // espeak-ng voice from the script of the text (default English).
    const voice = /[ऀ-ॿ]/.test(text)
      ? "hi"
      : /[ঀ-৿]/.test(text)
        ? "bn"
        : /[஀-௿]/.test(text)
          ? "ta"
          : /[ఀ-౿]/.test(text)
            ? "te"
            : /[؀-ۿ]/.test(text)
              ? "ar"
              : "en";
    await run(
      `espeak-ng -v ${voice} -s 155 -f ${q(`${outPath}.txt`)} -w ${q(`${outPath}.wav`)} && ffmpeg -hide_banner -loglevel error -y -i ${q(`${outPath}.wav`)} -b:a 128k ${q(outPath)}`,
    );
    return true;
  }
  const pick = await pickModel(userId, choice, isVoiceModel);
  if (!pick) return false;
  const apiKey = decrypt(pick.key.keyEnc);

  if (pick.key.provider === "elevenlabs") {
    const voice = /^[A-Za-z0-9]{10,40}$/.test(pref?.voiceName ?? "") ? pref!.voiceName! : "JBFqnCBsd6RMkjVDRZzb";
    const res = await apiFetch(
      "ElevenLabs TTS",
      `https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.slice(0, 4000), model_id: pick.model }),
      },
      "upload",
    );
    if (!res.ok) {
      const b = (await res.json().catch(() => ({}))) as { detail?: { message?: string } | string };
      throw new Error(`Voiceover failed (ElevenLabs): ${typeof b.detail === "string" ? b.detail : (b.detail?.message ?? res.status)}`);
    }
    await sbx.writeFiles([{ path: outPath, content: Buffer.from(await res.arrayBuffer()) }]);
    return true;
  }

  if (pick.key.provider === "openai") {
    const res = await apiFetch(
      "OpenAI TTS",
      "https://api.openai.com/v1/audio/speech",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: pick.model, voice: pref?.voiceName || "alloy", input: text.slice(0, 4000), response_format: "mp3" }),
      },
      "upload",
    );
    if (!res.ok)
      throw new Error(
        `Voiceover failed (${pick.model}): ${((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? res.status}`,
      );
    await sbx.writeFiles([{ path: outPath, content: Buffer.from(await res.arrayBuffer()) }]);
    return true;
  }

  // Gemini TTS returns raw 16-bit PCM (24 kHz mono); convert to mp3 in the sandbox.
  const res = await apiFetch(
    "Gemini TTS",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(pick.model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: text.slice(0, 4000) }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: pref?.voiceName || "Kore" } } } },
      }),
    },
    "upload",
  );
  const body = (await res.json().catch(() => ({}))) as {
    candidates?: { content?: { parts?: { inlineData?: { mimeType: string; data: string } }[] } }[];
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(`Voiceover failed (${pick.model}): ${body.error?.message ?? res.status}`);
  const audio = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!audio) throw new Error("The voice model returned no audio.");
  const rate = audio.mimeType.match(/rate=(\d+)/)?.[1] ?? "24000";
  await sbx.writeFiles([{ path: `${outPath}.pcm`, content: Buffer.from(audio.data, "base64") }]);
  await run(`ffmpeg -hide_banner -loglevel error -y -f s16le -ar ${rate} -ac 1 -i ${q(`${outPath}.pcm`)} -b:a 128k ${q(outPath)}`);
  return true;
}
