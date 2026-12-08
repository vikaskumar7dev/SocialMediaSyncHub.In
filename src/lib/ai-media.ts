import "server-only";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { getSandbox } from "@/lib/media-sandbox";
import { isImageModel, isVoiceModel } from "./ai-catalog";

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

/** Generates one image. Returns PNG/JPEG bytes. */
export async function generateImage(userId: string, prompt: string, aspect: Aspect = "1:1"): Promise<{ data: Buffer; mime: string; model: string }> {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const pick = await pickModel(userId, pref?.imageModel, isImageModel);
  if (!pick) throw new Error("No image model: connect an OpenAI or Google Gemini key under AI → Models & keys.");
  const apiKey = decrypt(pick.key.keyEnc);
  const full = `${prompt.slice(0, 3500)}\n\nNo text, letters or watermarks in the image unless asked.`;

  if (pick.key.provider === "openai") {
    const res = await apiFetch(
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
    const body = (await res.json().catch(() => ({}))) as { data?: { b64_json?: string; url?: string }[]; error?: { message?: string } };
    if (!res.ok) throw new Error(`Image generation failed (${pick.model}): ${body.error?.message ?? res.status}`);
    const item = body.data?.[0];
    if (item?.b64_json) return { data: Buffer.from(item.b64_json, "base64"), mime: "image/png", model: pick.model };
    if (item?.url) {
      const img = await apiFetch("OpenAI Images", item.url);
      return { data: Buffer.from(await img.arrayBuffer()), mime: img.headers.get("content-type") ?? "image/png", model: pick.model };
    }
    throw new Error("The image model returned no image.");
  }

  // Google Gemini image models.
  const res = await apiFetch(
    "Gemini",
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(pick.model)}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: full }] }],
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
    throw new Error(`The image model returned no image${body.candidates?.[0]?.finishReason ? ` (${body.candidates[0].finishReason})` : ""}.`);
  return { data: Buffer.from(part.inlineData.data, "base64"), mime: part.inlineData.mimeType, model: pick.model };
}

/**
 * Speaks `text` and writes the audio to `outPath` (mp3) inside the media sandbox.
 * Returns false when the user chose no voiceover.
 */
export async function speakToSandbox(userId: string, text: string, outPath: string): Promise<boolean> {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const choice = pref?.voiceModel ?? "";
  if (!choice) return false;
  const sbx = await getSandbox();
  const run = async (script: string) => {
    const r = await sbx.runCommand({ cmd: "bash", args: ["-c", script] });
    if (r.exitCode !== 0) throw new Error(`Voiceover failed: ${(await r.stderr()).slice(-200)}`);
  };
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

  if (choice === "espeak") {
    await sbx.writeFiles([{ path: `${outPath}.txt`, content: Buffer.from(text) }]);
    await run(
      `espeak-ng -s 155 -f ${q(`${outPath}.txt`)} -w ${q(`${outPath}.wav`)} && ffmpeg -hide_banner -loglevel error -y -i ${q(`${outPath}.wav`)} -b:a 128k ${q(outPath)}`,
    );
    return true;
  }
  const pick = await pickModel(userId, choice, isVoiceModel);
  if (!pick) return false;
  const apiKey = decrypt(pick.key.keyEnc);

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
