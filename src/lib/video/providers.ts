import "server-only";
import { experimental_generateVideo as generateVideo, gateway } from "ai";
import { createGoogle } from "@ai-sdk/google";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { aiConfigured } from "@/lib/ai";
import { GATEWAY_VIDEO_MODELS, isVideoModel, type Format } from "./catalog";
import { withFallback } from "@/lib/model-health";

/**
 * AI video models and free stock footage for Video Studio.
 *   video: AI Gateway (built-in), Google Veo (Gemini key), OpenAI Sora (OpenAI key), fal.ai (fal key)
 *   stock: Pexels, Pixabay, Unsplash (free keys) and Openverse (no key)
 */

type KeyRow = { id: string; provider: string; name: string; keyEnc: string; models: unknown };

export type VideoModelOption = { ref: string; label: string; group: string; perSecond?: number };

/** Video models this user can pick: built-in gateway models plus models on their own keys. */
export async function videoModelOptions(userId: string): Promise<VideoModelOption[]> {
  const opts: VideoModelOption[] = [];
  if (aiConfigured())
    for (const m of GATEWAY_VIDEO_MODELS) opts.push({ ref: `gateway:${m.id}`, label: `${m.label} · $${m.perSecond}/s`, group: "AI Gateway", perSecond: m.perSecond });
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })) as KeyRow[];
  for (const k of keys) {
    for (const m of ((k.models as string[] | null) ?? []).filter((id) => isVideoModel(k.provider, id)))
      opts.push({ ref: `key:${k.id}:${m}`, label: m, group: k.name });
  }
  return opts;
}

/** Stock visuals always work: Openverse pictures need no key; Pexels / Pixabay / Unsplash keys add footage and more photos. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function stockAvailable(_userId: string) {
  return true;
}

const aspectOf = (f: Format) => (f === "4:5" ? "9:16" : f) as "9:16" | "16:9" | "1:1";

/**
 * Generates one clip (MP4 bytes) for a scene. Waits for the provider (up to ~9 minutes).
 * With `image` the model animates that picture (image-to-video), which keeps characters consistent.
 */
export async function generateVideoClip(
  userId: string,
  ref: string,
  prompt: string,
  format: Format,
  seconds: number,
  image?: { data: Buffer; mime: string },
): Promise<Buffer> {
  const aspect = aspectOf(format);
  const text = prompt.slice(0, 1800);

  if (ref.startsWith("gateway:")) {
    if (!aiConfigured()) throw new Error("AI Gateway isn't set up (AI_GATEWAY_API_KEY).");
    return sdkVideo(gateway.video(ref.slice(8)), text, aspect, seconds, image);
  }
  const [, keyId, ...rest] = ref.split(":");
  const model = rest.join(":");
  const key = (await prisma.aiProviderKey.findFirst({ where: { id: keyId, userId } })) as KeyRow | null;
  if (!key) throw new Error("The key for this video model was removed. Pick another model.");
  const apiKey = decrypt(key.keyEnc);

  if (key.provider === "google") return sdkVideo(createGoogle({ apiKey }).video(model), text, aspect, seconds, image);
  if (key.provider === "openai") return soraVideo(apiKey, model, text, aspect, seconds, image);
  if (key.provider === "fal") return falVideo(apiKey, model, text, aspect, seconds);
  throw new Error(`${key.provider} has no video models.`);
}

/**
 * Like generateVideoClip, but when the chosen model fails (no credit, quota, rejected key…) it tries the
 * user's other video models: ones that worked before first (fastest first), then untested ones. With a start
 * image, models that can animate a picture are preferred. Returns which model made the clip.
 */
export async function generateVideoClipWithFallback(
  userId: string,
  pinned: string,
  prompt: string,
  format: Format,
  seconds: number,
  image?: { data: Buffer; mime: string },
): Promise<{ clip: Buffer; ref: string; label: string; errors: string[] }> {
  const opts = await videoModelOptions(userId);
  const takesImage = (ref: string) => !/^key:/.test(ref) || !opts.find((o) => o.ref === ref)?.group.match(/fal/i);
  const list = [
    { ref: pinned, label: opts.find((o) => o.ref === pinned)?.label ?? pinned.split(":").pop()!, keyId: pinned.startsWith("key:") ? pinned.split(":")[1] : undefined },
    ...opts
      .filter((o) => !image || takesImage(o.ref))
      .concat(image ? opts.filter((o) => !takesImage(o.ref)) : [])
      .map((o) => ({ ref: o.ref, label: o.label, keyId: o.ref.startsWith("key:") ? o.ref.split(":")[1] : undefined })),
  ];
  const { value, used, errors } = await withFallback(userId, "video", list, (c) => generateVideoClip(userId, c.ref, prompt, format, seconds, image), {
    pinned,
    max: 3,
  });
  return { clip: value, ref: used.ref, label: used.label, errors };
}

async function sdkVideo(model: Parameters<typeof generateVideo>[0]["model"], prompt: string, aspect: string, seconds: number, image?: { data: Buffer }) {
  const run = (duration?: number) =>
    generateVideo({
      model,
      prompt: image ? { image: new Uint8Array(image.data), text: prompt } : prompt,
      aspectRatio: aspect as `${number}:${number}`,
      ...(duration ? { duration } : {}),
      maxRetries: 0,
      poll: { intervalMs: 6000, timeoutMs: 9 * 60_000 },
    });
  let r;
  try {
    r = await run(Math.max(4, Math.min(8, Math.round(seconds))));
  } catch (e) {
    // Some models only accept fixed durations: retry with the model's default.
    if (!/duration/i.test(String((e as Error)?.message))) throw e;
    r = await run();
  }
  return Buffer.from(r.video.uint8Array);
}

async function soraVideo(apiKey: string, model: string, prompt: string, aspect: string, seconds: number, image?: { data: Buffer; mime: string }) {
  const size = aspect === "16:9" ? "1280x720" : "720x1280";
  const fd = new FormData();
  // Sora needs the start image at exactly the video size; the engine sends one already resized.
  if (image) fd.set("input_reference", new Blob([new Uint8Array(image.data)], { type: image.mime }), image.mime.includes("png") ? "start.png" : "start.jpg");
  fd.set("model", model);
  fd.set("prompt", prompt);
  fd.set("size", size);
  fd.set("seconds", String(seconds <= 5 ? 4 : seconds <= 9 ? 8 : 12));
  const auth = { Authorization: `Bearer ${apiKey}` };
  const res = await apiFetch("OpenAI Sora", "https://api.openai.com/v1/videos", { method: "POST", headers: auth, body: fd }, "upload");
  const job = (await res.json().catch(() => ({}))) as { id?: string; status?: string; error?: { message?: string } };
  if (!res.ok || !job.id) throw new Error(`Sora: ${job.error?.message ?? res.status}`);
  const until = Date.now() + 9 * 60_000;
  for (;;) {
    await new Promise((r) => setTimeout(r, 8000));
    const s = await apiFetch("OpenAI Sora", `https://api.openai.com/v1/videos/${job.id}`, { headers: auth });
    const b = (await s.json().catch(() => ({}))) as { status?: string; error?: { message?: string } };
    if (b.status === "completed") break;
    if (b.status === "failed") throw new Error(`Sora: ${b.error?.message ?? "generation failed"}`);
    if (Date.now() > until) throw new Error("Sora took too long.");
  }
  const v = await apiFetch("OpenAI Sora", `https://api.openai.com/v1/videos/${job.id}/content`, { headers: auth }, "upload");
  if (!v.ok) throw new Error(`Sora download: ${v.status}`);
  return Buffer.from(await v.arrayBuffer());
}

async function falVideo(apiKey: string, model: string, prompt: string, aspect: string, seconds: number) {
  if (!/^[\w./-]+$/.test(model)) throw new Error("Invalid fal.ai model id.");
  const auth = { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" };
  const res = await apiFetch("fal.ai", `https://queue.fal.run/${model}`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ prompt, aspect_ratio: aspect, duration: String(seconds <= 6 ? 5 : 10) }),
  });
  const q = (await res.json().catch(() => ({}))) as { status_url?: string; response_url?: string; detail?: unknown };
  if (!res.ok || !q.status_url || !q.response_url)
    throw new Error(res.status === 401 || res.status === 403 ? "fal.ai rejected the API key." : `fal.ai: ${JSON.stringify(q.detail ?? res.status).slice(0, 200)}`);
  const until = Date.now() + 9 * 60_000;
  for (;;) {
    await new Promise((r) => setTimeout(r, 6000));
    const s = await apiFetch("fal.ai", q.status_url, { headers: auth });
    const b = (await s.json().catch(() => ({}))) as { status?: string };
    if (b.status === "COMPLETED") break;
    if (Date.now() > until) throw new Error("fal.ai took too long.");
  }
  const out = await apiFetch("fal.ai", q.response_url, { headers: auth });
  const body = (await out.json().catch(() => ({}))) as { video?: { url?: string }; detail?: unknown };
  if (!body.video?.url) throw new Error(`fal.ai returned no video${body.detail ? `: ${JSON.stringify(body.detail).slice(0, 160)}` : ""}.`);
  const v = await apiFetch("fal.ai", body.video.url, {}, "upload");
  if (!v.ok) throw new Error(`fal.ai download: ${v.status}`);
  return Buffer.from(await v.arrayBuffer());
}

// ─── Stock footage ────────────────────────────────────────────────────────

export type StockClip = { id: string; url: string; source: "pexels" | "pixabay"; credit: string };

/** Finds a stock video for `query` that isn't in `used`. Pexels first, then Pixabay. */
export async function findStockClip(userId: string, query: string, format: Format, used: Set<string>): Promise<StockClip | null> {
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId, provider: { in: ["pexels", "pixabay"] } } })) as KeyRow[];
  const orientation = format === "16:9" ? "landscape" : format === "1:1" ? "square" : "portrait";
  const want = format === "16:9" ? 1080 : 1920;
  for (const k of keys.sort((a) => (a.provider === "pexels" ? -1 : 1))) {
    const apiKey = decrypt(k.keyEnc);
    try {
      if (k.provider === "pexels") {
        const res = await apiFetch(
          "Pexels",
          `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=${orientation}&per_page=12&size=medium`,
          { headers: { Authorization: apiKey } },
        );
        if (!res.ok) continue;
        const b = (await res.json()) as {
          videos?: { id: number; duration: number; user?: { name?: string }; video_files: { link: string; width: number; height: number; file_type: string }[] }[];
        };
        for (const v of b.videos ?? []) {
          const id = `pexels:${v.id}`;
          if (used.has(id) || v.duration < 3) continue;
          const files = v.video_files.filter((f) => f.file_type === "video/mp4" && f.height && f.width);
          const best = files.sort((a, b2) => Math.abs(Math.max(a.width, a.height) - want) - Math.abs(Math.max(b2.width, b2.height) - want))[0];
          if (best) return { id, url: best.link, source: "pexels", credit: `${v.user?.name ?? "Pexels"} (Pexels)` };
        }
      } else {
        const res = await apiFetch(
          "Pixabay",
          `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query.slice(0, 90))}&per_page=12&safesearch=true`,
          {},
        );
        if (!res.ok) continue;
        const b = (await res.json()) as { hits?: { id: number; duration: number; user?: string; videos: Record<string, { url: string; width: number }> }[] };
        for (const v of b.hits ?? []) {
          const id = `pixabay:${v.id}`;
          if (used.has(id) || v.duration < 3) continue;
          const f = v.videos.large?.url ? v.videos.large : v.videos.medium;
          if (f?.url) return { id, url: f.url, source: "pixabay", credit: `${v.user ?? "Pixabay"} (Pixabay)` };
        }
      }
    } catch {
      // try the next provider
    }
  }
  return null;
}

export type StockPicture = { id: string; url: string; source: string; credit: string };

const UA = { "User-Agent": "SocialMediaSyncHub/1.0 (video studio)" };
let openverseBackoff = 0;

/**
 * Finds a stock picture for `query` that isn't in `used`. Uses every connected source — Pixabay (illustrations
 * or photos), Pexels photos, Unsplash — and always Openverse (free, no key; openly licensed images, credited).
 * `illustrated` puts drawn/painted sources first, for cartoon and painted story templates.
 */
export async function findStockPicture(userId: string, query: string, format: Format, used: Set<string>, illustrated = false): Promise<StockPicture | null> {
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId, provider: { in: ["pexels", "pixabay", "unsplash"] } } })) as KeyRow[];
  const key = (p: string) => {
    const k = keys.find((x) => x.provider === p);
    return k ? decrypt(k.keyEnc) : null;
  };
  const tall = format !== "16:9" && format !== "1:1";
  const q = encodeURIComponent(query.slice(0, 90));

  const pixabay = async (type: "illustration" | "photo"): Promise<StockPicture | null> => {
    const k = key("pixabay");
    if (!k) return null;
    const res = await apiFetch(
      "Pixabay",
      `https://pixabay.com/api/?key=${encodeURIComponent(k)}&q=${q}&image_type=${type}&orientation=${tall ? "vertical" : "horizontal"}&per_page=20&safesearch=true`,
      {},
    );
    if (!res.ok) return null;
    const b = (await res.json()) as { hits?: { id: number; user?: string; largeImageURL?: string }[] };
    const hit = (b.hits ?? []).find((h) => h.largeImageURL && !used.has(`pixabay-img:${h.id}`));
    return hit ? { id: `pixabay-img:${hit.id}`, url: hit.largeImageURL!, source: "pixabay", credit: `${hit.user ?? "Pixabay"} (Pixabay)` } : null;
  };
  const pexels = async (): Promise<StockPicture | null> => {
    const k = key("pexels");
    if (!k) return null;
    const res = await apiFetch("Pexels", `https://api.pexels.com/v1/search?query=${q}&orientation=${tall ? "portrait" : "landscape"}&per_page=20`, {
      headers: { Authorization: k },
    });
    if (!res.ok) return null;
    const b = (await res.json()) as { photos?: { id: number; photographer?: string; src: { large2x?: string; portrait?: string; landscape?: string } }[] };
    const p = (b.photos ?? []).find((x) => !used.has(`pexels-img:${x.id}`));
    const url = p && (p.src.large2x ?? (tall ? p.src.portrait : p.src.landscape));
    return p && url ? { id: `pexels-img:${p.id}`, url, source: "pexels", credit: `${p.photographer ?? "Pexels"} (Pexels)` } : null;
  };
  const unsplash = async (): Promise<StockPicture | null> => {
    // The account's own key first, else the app's key from the environment.
    const k = key("unsplash") ?? (process.env.UNSPLASH_ACCESS_KEY?.trim() || null);
    if (!k) return null;
    const res = await apiFetch("Unsplash", `https://api.unsplash.com/search/photos?query=${q}&orientation=${tall ? "portrait" : "landscape"}&per_page=20&content_filter=high`, {
      headers: { Authorization: `Client-ID ${k}`, "Accept-Version": "v1" },
    });
    if (!res.ok) return null;
    const b = (await res.json()) as { results?: { id: string; urls: { regular?: string }; user?: { name?: string }; links?: { download_location?: string } }[] };
    const p = (b.results ?? []).find((x) => x.urls.regular && !used.has(`unsplash:${x.id}`));
    if (!p) return null;
    // Unsplash asks apps to report a download when a photo is used.
    if (p.links?.download_location) void fetch(p.links.download_location, { headers: { Authorization: `Client-ID ${k}` } }).catch(() => {});
    return { id: `unsplash:${p.id}`, url: p.urls.regular!, source: "unsplash", credit: `${p.user?.name ?? "Unsplash"} (Unsplash)` };
  };
  const license = (l?: string, v?: string) => (/^(cc0|pdm)$/i.test(l ?? "") ? String(l).toUpperCase() : `CC ${String(l ?? "").toUpperCase()} ${v ?? ""}`.trim());
  // Openverse (no key): one search per query, any shape, best match picked here; pauses for a minute after a 429.
  const openverse = async (prefer: "illustration" | "photograph"): Promise<StockPicture | null> => {
    if (Date.now() < openverseBackoff) return null;
    const res = await apiFetch("Openverse", `https://api.openverse.org/v1/images/?q=${q}&page_size=20&license_type=commercial&mature=false`, { headers: UA });
    if (res.status === 429) openverseBackoff = Date.now() + 60_000;
    if (!res.ok) return null;
    type R = { id: string; url?: string; creator?: string; license?: string; license_version?: string; source?: string; width?: number; height?: number; category?: string | null };
    const list = ((await res.json()) as { results?: R[] }).results ?? [];
    const ok = list.filter((x) => x.url && (x.width ?? 1000) >= 600 && !used.has(`openverse:${x.id}`));
    const shape = (x: R) => (x.width && x.height ? (tall ? x.height >= x.width : x.width >= x.height) : true);
    const score = (x: R) => (x.category === prefer ? 2 : 0) + (shape(x) ? 1 : 0);
    const p = ok.sort((a, b2) => score(b2) - score(a))[0];
    return p ? { id: `openverse:${p.id}`, url: p.url!, source: "openverse", credit: `${p.creator ? `${p.creator}, ` : ""}${p.source ?? "Openverse"} (${license(p.license, p.license_version)})` } : null;
  };
  // Wikimedia Commons (no key): freely licensed photos, paintings and drawings.
  const commons = async (): Promise<StockPicture | null> => {
    const res = await apiFetch(
      "Wikimedia Commons",
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=20&gsrsearch=${encodeURIComponent(`filetype:bitmap ${query.slice(0, 80)}`)}&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=1600`,
      { headers: UA },
    );
    if (!res.ok) return null;
    type Info = { thumburl?: string; url?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: string }> };
    const pages = Object.values(((await res.json()) as { query?: { pages?: Record<string, { pageid: number; index?: number; imageinfo?: Info[] }> } }).query?.pages ?? {}).sort(
      (a, b2) => (a.index ?? 0) - (b2.index ?? 0),
    );
    const strip = (h?: string) => (h ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    for (const pg of pages) {
      const ii = pg.imageinfo?.[0];
      const lic = strip(ii?.extmetadata?.LicenseShortName?.value);
      if (!ii?.thumburl || (ii.width ?? 0) < 600 || used.has(`commons:${pg.pageid}`)) continue;
      // Only licences that allow reuse in a video (public domain / CC0 / CC BY / CC BY-SA).
      if (!/public domain|^pd|cc0|cc by(-sa)? /i.test(`${lic} `) || /nc|nd/i.test(lic)) continue;
      return { id: `commons:${pg.pageid}`, url: ii.thumburl, source: "commons", credit: `${strip(ii.extmetadata?.Artist?.value) || "Unknown"}, Wikimedia Commons (${lic})` };
    }
    return null;
  };

  const order: (() => Promise<StockPicture | null>)[] = illustrated
    ? [() => pixabay("illustration"), () => openverse("illustration"), pexels, unsplash, () => pixabay("photo"), commons]
    : [pexels, unsplash, () => pixabay("photo"), () => openverse("photograph"), commons, () => pixabay("illustration")];
  for (const find of order) {
    try {
      const hit = await find();
      if (hit) return hit;
    } catch {
      // next source
    }
  }
  return null;
}

/** ElevenLabs sound effect from a text prompt (MP3 bytes), or null when no ElevenLabs key is connected. */
export async function soundEffect(userId: string, prompt: string, seconds: number): Promise<Buffer | null> {
  const key = await prisma.aiProviderKey.findFirst({ where: { userId, provider: "elevenlabs" } });
  if (!key) return null;
  const res = await apiFetch(
    "ElevenLabs SFX",
    "https://api.elevenlabs.io/v1/sound-generation",
    {
      method: "POST",
      headers: { "xi-api-key": decrypt(key.keyEnc), "Content-Type": "application/json" },
      body: JSON.stringify({ text: prompt.slice(0, 450), duration_seconds: Math.max(0.5, Math.min(22, seconds)) }),
    },
    "upload",
  );
  if (!res.ok) throw new Error(`ElevenLabs sound effect failed (${res.status}).`);
  return Buffer.from(await res.arrayBuffer());
}

// ─── Script (text) model choices for Video Studio ─────────────────────────

let gatewayCache: { at: number; ids: string[] } | null = null;
/** Text models from well-known makers on the AI Gateway (Claude, Gemini, GPT…), cached for an hour. */
async function gatewayTextModels(): Promise<string[]> {
  if (gatewayCache && Date.now() - gatewayCache.at < 3_600_000) return gatewayCache.ids;
  try {
    const res = await fetch("https://ai-gateway.vercel.sh/v1/models", { signal: AbortSignal.timeout(6000) });
    const body = (await res.json()) as { data?: { id: string; type?: string }[] };
    const ids = (body.data ?? [])
      .filter((m) => m.type === "language" && /^(anthropic|google|openai|xai|meta|mistral|deepseek|alibaba)\//.test(m.id))
      .map((m) => m.id)
      .sort();
    gatewayCache = { at: Date.now(), ids };
    return ids;
  } catch {
    return gatewayCache?.ids ?? [];
  }
}

export type ScriptModelOption = { ref: string; label: string; group: string };

export async function scriptModelOptions(userId: string): Promise<ScriptModelOption[]> {
  const { BUILTIN_MODELS, isTextModel, providerLabel } = await import("@/lib/ai-catalog");
  const opts: ScriptModelOption[] = [{ ref: "", label: "My Writing model (AI settings)", group: "Default" }];
  const keys = (await prisma.aiProviderKey.findMany({ where: { userId }, orderBy: { createdAt: "asc" } })) as KeyRow[];
  for (const k of keys) {
    const models = ((k.models as string[] | null) ?? []).filter(isTextModel);
    // Show each key's newest-looking models first (Claude, Gemini, GPT…), capped to keep the list usable.
    for (const m of models.sort().reverse().slice(0, 40)) opts.push({ ref: `key:${k.id}:${m}`, label: m, group: `${k.name} (${providerLabel(k.provider)})` });
  }
  if (aiConfigured()) {
    for (const m of BUILTIN_MODELS) opts.push({ ref: `gateway:${m.id}`, label: `${m.label} (free)`, group: "AI Gateway: free" });
    for (const id of await gatewayTextModels()) opts.push({ ref: `gateway:${id}`, label: id, group: "AI Gateway: paid models (Claude, Gemini, GPT…)" });
  }
  // The free built-ins also appear in the gateway's full list: keep the first (labelled "free") entry.
  const seen = new Set<string>();
  return opts.filter((o) => (seen.has(o.ref) ? false : (seen.add(o.ref), true)));
}

/** Which voice the Studio's "default" choice uses (for labels). */
export async function defaultVoiceLabel(userId: string) {
  const pref = await prisma.aiPreference.findUnique({ where: { userId } });
  const v = pref?.voiceModel ?? "";
  if (!v) return null;
  if (v === "espeak") return "Free robot voice (espeak)";
  return v.startsWith("key:") ? v.split(":").slice(2).join(":") : v;
}
