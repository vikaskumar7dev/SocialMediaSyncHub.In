import "server-only";
import { generateText } from "ai";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { generateOnce } from "@/lib/ai";
import { modelFor } from "@/lib/ai-models";
import { withFallback } from "@/lib/model-health";
import { readMediaAsBlob } from "@/lib/media";
import { getSandbox, runInSandbox, sandboxConfigured } from "@/lib/media-sandbox";
import { transcriber } from "@/lib/clips/engine";
import { visionCandidates } from "@/lib/video/reference";
import { getFeed, type FeedItem } from "@/lib/meta/content";
import { getOwnedAccount } from "@/lib/meta/accounts";
import { errorMessage } from "@/lib/meta/graph";
import { PLATFORM_LIMITS, type Platform, type PostType } from "@/lib/meta/rules";
import type { ProviderId } from "@/lib/ai-catalog";

/**
 * "AI enhance" for the composer: looks at the attached photo/video (frames + speech), learns from the user's
 * past posts and their engagement, and returns per-platform copy, SEO extras and posting times. Nothing is
 * applied here; the composer shows it for review.
 */

export type EnhanceInput = {
  message: string;
  /** Per-platform texts when "Customize the text for each platform" is on. */
  overrides: Partial<Record<Platform, string>>;
  platforms: Platform[];
  accountIds: string[];
  mediaIds: string[];
  postType: PostType;
};

export type BestTime = { iso: string; label: string; reason: string };
export type PlatformEnhance = {
  platform: Platform;
  hook: string;
  body: string;
  cta: string;
  /** hook + body + cta + hashtags, ready to paste. */
  text: string;
  hashtags: string[];
  keywords: string[];
  times: BestTime[];
  timesFromData: boolean;
};
export type EnhanceResult = {
  language: string;
  mediaSummary: string;
  insights: string[];
  youtube?: { title: string; description: string; tags: string[]; hashtags: string[] };
  platforms: PlatformEnhance[];
  notes: string[];
  model: string;
};

const IST_OFFSET_MIN = 330;
const FRAMES = 6;
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
/** Rejects after ms (the work itself keeps running, but the panel answers). */
const within = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} took too long`)), ms))]);
/** AI_ENHANCE_DEBUG=1 logs how long each phase takes. */
async function timed<T>(label: string, p: Promise<T>): Promise<T> {
  const t = Date.now();
  try {
    return await p;
  } finally {
    if (process.env.AI_ENHANCE_DEBUG) console.log(`[ai-enhance] ${label} ${((Date.now() - t) / 1000).toFixed(1)}s`);
  }
}
const NAME: Record<Platform, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", THREADS: "Threads", YOUTUBE: "YouTube", LINKEDIN: "LinkedIn" };

// ─── 1. Media ────────────────────────────────────────────────────────────

type MediaLook = { images: { data: Buffer; mime: string }[]; transcript: string; facts: string; notes: string[] };

async function lookAtMedia(userId: string, mediaIds: string[]): Promise<MediaLook> {
  const out: MediaLook = { images: [], transcript: "", facts: "", notes: [] };
  if (!mediaIds.length) return out;
  const rows = await prisma.media.findMany({ where: { userId, id: { in: mediaIds.slice(0, 10) } } });
  const media = mediaIds.map((id) => rows.find((m) => m.id === id)).filter((m): m is (typeof rows)[number] => !!m);
  out.facts = media
    .map((m) => `${m.kind === "VIDEO" ? "video" : "photo"} "${m.originalName}"${m.width && m.height ? ` ${m.width}x${m.height}` : ""}${m.duration ? ` ${m.duration.toFixed(0)}s` : ""}`)
    .join("; ");

  // Photos: send up to 4 as they are (small enough for any vision model).
  for (const m of media.filter((x) => x.kind === "IMAGE").slice(0, 4)) {
    try {
      const blob = await readMediaAsBlob(m);
      if (blob.size <= 8 * 1024 * 1024) out.images.push({ data: Buffer.from(await blob.arrayBuffer()), mime: m.mime });
    } catch {}
  }

  // A video: frames + speech from the media sandbox.
  const video = media.find((x) => x.kind === "VIDEO" && !x.mime.startsWith("audio/"));
  if (video) {
    if (!sandboxConfigured()) {
      out.notes.push("The media sandbox isn't set up, so the video's frames and speech weren't analysed (only its name and length).");
      return out;
    }
    const dir = `/data/jobs/enhance-${video.id}-${Date.now().toString(36)}`;
    const file = `v.${video.ext}`;
    try {
      const sbx = await getSandbox();
      await runInSandbox(`mkdir -p ${q(dir)}`, { timeoutMs: 30_000 });
      await sbx.writeFiles([{ path: `${dir}/${file}`, content: Buffer.from(await (await readMediaAsBlob(video)).arrayBuffer()) }]);
      const dur = video.duration && video.duration > 0 ? video.duration : 30;
      const fr = await runInSandbox(
        `cd ${q(dir)} && for k in $(seq 0 ${FRAMES - 1}); do ffmpeg -hide_banner -loglevel error -y -ss $(awk "BEGIN{print ${dur} * ($k + 0.5) / ${FRAMES}}") -i ${q(file)} -frames:v 1 -vf "scale='if(gt(iw,ih),640,-2)':'if(gt(iw,ih),-2,640)'" -q:v 5 f$k.jpg; done; ls f*.jpg 2>/dev/null; ffprobe -v error -select_streams a -show_entries stream=codec_type -of csv=p=0 ${q(file)} | head -1`,
        { timeoutMs: 120_000 },
      );
      for (const name of fr.out.split("\n").filter((l) => l.trim().endsWith(".jpg"))) {
        const b = await sbx.readFileToBuffer({ path: `${dir}/${name.trim()}` });
        if (b?.length) out.images.push({ data: b, mime: "image/jpeg" });
      }
      const hasAudio = /^audio/m.test(fr.out);
      const t = hasAudio ? await transcriber(userId) : null;
      if (hasAudio && !t) out.notes.push("No Groq or OpenAI key is connected, so the video's speech wasn't transcribed.");
      if (t) {
        const a = await runInSandbox(`cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i ${q(file)} -t 600 -vn -ac 1 -ar 16000 -b:a 32k a.mp3`, { timeoutMs: 120_000 });
        const audio = a.code === 0 ? await sbx.readFileToBuffer({ path: `${dir}/a.mp3` }) : null;
        if (audio?.length) {
          const form = new FormData();
          form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }), "a.mp3");
          form.set("model", t.models[0]);
          const res = await fetch(t.url, { method: "POST", headers: { Authorization: `Bearer ${t.apiKey}` }, body: form, signal: AbortSignal.timeout(90_000) }).catch(() => null);
          if (res?.ok) out.transcript = String(((await res.json().catch(() => ({}))) as { text?: string }).text ?? "").trim();
          else out.notes.push(`Transcription with ${t.name} failed${res ? ` (HTTP ${res.status})` : ""}.`);
        }
      }
    } catch (e) {
      out.notes.push(`Couldn't analyse the video (${errorMessage(e).slice(0, 160)}).`);
    } finally {
      await runInSandbox(`rm -rf ${q(dir)}`, { timeoutMs: 30_000 }).catch(() => undefined);
    }
  }
  return out;
}

/** One paragraph describing what's in the media, from a vision model (with fallback). */
async function describeMedia(userId: string, look: MediaLook): Promise<{ text: string; model: string }> {
  if (!look.images.length) return { text: "", model: "" };
  const cands = await visionCandidates(userId);
  if (!cands.length) {
    look.notes.push("No vision model (Gemini, GPT-4o/5 or Claude key) is connected, so the media itself wasn't looked at.");
    return { text: "", model: "" };
  }
  try {
    const r = await withFallback(
      userId,
      "vision",
      cands,
      async (c) =>
        (
          await generateText({
            model: modelFor(c.provider as ProviderId, decrypt(c.apiKey), c.model, c.baseUrl),
            maxOutputTokens: 1200,
            maxRetries: 1,
            abortSignal: AbortSignal.timeout(60_000),
            messages: [
              {
                role: "user",
                content: [
                  {
                    type: "text",
                    text: `These ${look.images.length} images are ${look.facts.includes("video") ? "frames (start to end) of a short video" : "photos"} for a social media post. Describe in max 120 words: the subject/topic, what happens, on-screen text (quote it exactly), setting, mood, and who it's for. Plain text.`,
                  },
                  ...look.images.map((f) => ({ type: "image" as const, image: f.data, mediaType: f.mime })),
                ],
              },
            ],
          })
        ).text.trim(),
      { max: 4 },
    );
    return { text: r.value, model: r.used.label };
  } catch (e) {
    look.notes.push(`No vision model could look at the media (${errorMessage(e).slice(0, 400)}).`);
    return { text: "", model: "" };
  }
}

// ─── 2. Past performance ─────────────────────────────────────────────────

type Sample = { platform: Platform; text: string; at: Date; type: string; eng: number };

const istParts = (d: Date) => {
  const t = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return { hour: t.getUTCHours(), dow: t.getUTCDay() };
};
const hashtagsOf = (s: string) => (s.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.toLowerCase());
const lengthBucket = (n: number) => (n < 80 ? "short (<80 chars)" : n < 300 ? "medium (80-300 chars)" : "long (300+ chars)");
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function pastSamples(userId: string, accountIds: string[], notes: string[]): Promise<Sample[]> {
  const samples: Sample[] = [];
  const accounts = await prisma.socialAccount.findMany({ where: { userId, id: { in: accountIds }, status: "ACTIVE" }, select: { id: true, platform: true, name: true } });
  await Promise.all(
    accounts.map(async (a) => {
      try {
        const feed: FeedItem[] = await within(
          getOwnedAccount(userId, a.id).then((acc) => (acc ? getFeed(acc, 25) : [])),
          15_000,
          "Reading past posts",
        );
        for (const p of feed) {
          const at = new Date(p.createdAt);
          if (Number.isNaN(at.getTime())) continue;
          samples.push({ platform: a.platform as Platform, text: p.text ?? "", at, type: p.mediaType ?? "post", eng: p.likes + p.comments * 2 + p.shares * 3 });
        }
      } catch (e) {
        notes.push(`Couldn't read past posts of ${a.name} (${NAME[a.platform as Platform]}): ${errorMessage(e).slice(0, 120)}`);
      }
    }),
  );
  return samples;
}

type Learned = { summary: string[]; bestHours: Partial<Record<Platform, { hours: number[]; days: number[] }>> };

function learn(samples: Sample[], platforms: Platform[]): Learned {
  const summary: string[] = [];
  const bestHours: Learned["bestHours"] = {};
  if (!samples.length) return { summary: ["No past posts with engagement were found, so general best practice is used."], bestHours };
  const avg = (xs: Sample[]) => (xs.length ? xs.reduce((s, x) => s + x.eng, 0) / xs.length : 0);
  const overall = avg(samples);
  summary.push(`${samples.length} recent posts analysed, average engagement score ${overall.toFixed(1)} (likes + 2×comments + 3×shares).`);

  const group = <K extends string | number>(xs: Sample[], key: (s: Sample) => K) => {
    const m = new Map<K, Sample[]>();
    for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
    return [...m.entries()].map(([k, v]) => ({ k, n: v.length, avg: avg(v) })).sort((a, b) => b.avg - a.avg);
  };
  const types = group(samples, (s) => s.type.toLowerCase()).filter((g) => g.n >= 2);
  if (types.length > 1) summary.push(`Formats by engagement: ${types.map((t) => `${t.k} ${t.avg.toFixed(1)} (${t.n})`).join(", ")}.`);
  const lens = group(samples, (s) => lengthBucket(s.text.length)).filter((g) => g.n >= 2);
  if (lens.length > 1) summary.push(`Caption length: ${lens.map((t) => `${t.k} ${t.avg.toFixed(1)}`).join(", ")}.`);

  const tagScore = new Map<string, { n: number; eng: number }>();
  for (const s of samples) for (const h of new Set(hashtagsOf(s.text))) tagScore.set(h, { n: (tagScore.get(h)?.n ?? 0) + 1, eng: (tagScore.get(h)?.eng ?? 0) + s.eng });
  const tags = [...tagScore.entries()].filter(([, v]) => v.n >= 2).sort((a, b) => b[1].eng / b[1].n - a[1].eng / a[1].n).slice(0, 12);
  if (tags.length) summary.push(`Hashtags on the best posts: ${tags.map(([h]) => h).join(" ")}.`);

  const top = [...samples].sort((a, b) => b.eng - a.eng).slice(0, 5).filter((s) => s.eng > 0 && s.text.trim());
  if (top.length) summary.push(`Top posts: ${top.map((s) => `[${NAME[s.platform]}, ${s.eng}] "${s.text.replace(/\s+/g, " ").slice(0, 140)}"`).join(" | ")}`);

  for (const p of platforms) {
    // Platform's own posts first; fall back to all posts when a platform has too few.
    const own = samples.filter((s) => s.platform === p);
    const pool = own.length >= 8 ? own : samples.length >= 12 ? samples : [];
    if (!pool.length) continue;
    const prior = avg(pool);
    // Smoothed average per hour (2-hour windows), so one lucky post doesn't decide.
    const hourScore = Array.from({ length: 24 }, (_, h) => {
      const xs = pool.filter((s) => {
        const d = Math.abs(istParts(s.at).hour - h);
        return Math.min(d, 24 - d) <= 1;
      });
      return (xs.reduce((s, x) => s + x.eng, 0) + prior * 2) / (xs.length + 2);
    });
    const hours: number[] = [];
    for (const h of hourScore.map((v, h) => ({ v, h })).sort((a, b) => b.v - a.v)) {
      if (h.h < 7 || h.h > 23) continue;
      if (hours.every((x) => Math.abs(x - h.h) >= 3)) hours.push(h.h);
      if (hours.length === 3) break;
    }
    const days = group(pool, (s) => istParts(s.at).dow)
      .filter((g) => g.n >= 2)
      .slice(0, 3)
      .map((g) => Number(g.k));
    bestHours[p] = { hours: hours.sort((a, b) => a - b), days };
    summary.push(`${NAME[p]}: best hours (IST) ${hours.map((h) => `${h}:00`).join(", ")}${days.length ? `; best days ${days.map((d) => DOW[d]).join(", ")}` : ""}${own.length < 8 ? " (from all accounts)" : ""}.`);
  }
  return { summary, bestHours };
}

// ─── 3. Posting times ────────────────────────────────────────────────────

/** General IST defaults when there isn't enough data (Indian audiences: lunch, evening commute, after dinner). */
const DEFAULT_HOURS: Record<Platform, number[]> = {
  FACEBOOK: [13, 19, 21],
  INSTAGRAM: [11, 19, 21],
  THREADS: [9, 13, 20],
  YOUTUBE: [12, 18, 20],
  LINKEDIN: [9, 12, 17],
};

function upcomingTimes(p: Platform, learned: Learned["bestHours"][Platform], now = new Date()): BestTime[] {
  const hours = learned?.hours.length ? learned.hours : DEFAULT_HOURS[p];
  const days = learned?.days ?? [];
  const out: BestTime[] = [];
  const nowIst = new Date(now.getTime() + IST_OFFSET_MIN * 60_000);
  for (let d = 0; d < 4 && out.length < 6; d++) {
    const day = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate() + d));
    const dow = day.getUTCDay();
    if (p === "LINKEDIN" && (dow === 0 || dow === 6)) continue; // LinkedIn is a weekday network
    for (const h of hours) {
      const at = new Date(day.getTime() + h * 3600_000 - IST_OFFSET_MIN * 60_000);
      if (at.getTime() < now.getTime() + 20 * 60_000) continue;
      const dayLabel = d === 0 ? "Today" : d === 1 ? "Tomorrow" : DOW[dow];
      out.push({
        iso: at.toISOString(),
        label: `${dayLabel} ${String(h).padStart(2, "0")}:00 IST`,
        reason: learned?.hours.length
          ? `Your posts get the most engagement around ${h}:00${days.includes(dow) ? `, and ${DOW[dow]} is one of your best days` : ""}.`
          : `Typical peak for ${NAME[p]} audiences in India.`,
      });
      if (out.length >= 6) break;
    }
  }
  return out;
}

// ─── 4. Writing ──────────────────────────────────────────────────────────

const RULES: Record<Platform, string> = {
  FACEBOOK: "Facebook: conversational, 1-3 short paragraphs, 3-5 hashtags.",
  INSTAGRAM: `Instagram: hook in the first line, short lines, a few emojis, 15-25 hashtags (mix of broad and niche, max ${PLATFORM_LIMITS.INSTAGRAM.hashtagMax}), caption max 2200 chars; include searchable keywords naturally in the caption (Instagram SEO).`,
  THREADS: "Threads: casual and punchy, max 450 characters in total, at most 1 hashtag.",
  YOUTUBE: "YouTube: the text is the video description: first 2 lines hook + summary with the main keyword, then details, then a subscribe call to action; 3-5 hashtags.",
  LINKEDIN: "LinkedIn: professional, strong first line, short paragraphs, a question at the end, 3-5 hashtags, max 3000 chars.",
};

function extractJson(text: string): unknown {
  const s = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("The AI didn't return JSON.");
  return JSON.parse(s.slice(a, b + 1));
}
const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const list = (v: unknown, n: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).slice(0, n) : []);
const tagify = (xs: string[]) => [...new Set(xs.map((h) => `#${h.replace(/^#+/, "").replace(/[\s#]+/g, "")}`).filter((h) => h.length > 1))];

function fitYtTags(tags: string[]) {
  const out: string[] = [];
  let total = 0;
  for (const raw of tags) {
    const t = raw.replace(/^#/, "").replace(/[<>,]/g, "").trim().slice(0, 60);
    if (!t || out.some((x) => x.toLowerCase() === t.toLowerCase())) continue;
    const cost = t.length + (t.includes(" ") ? 2 : 0) + (out.length ? 1 : 0);
    if (total + cost > PLATFORM_LIMITS.YOUTUBE.tagsMax) continue;
    out.push(t);
    total += cost;
  }
  return out;
}

export async function enhancePost(userId: string, input: EnhanceInput): Promise<EnhanceResult> {
  const platforms = [...new Set(input.platforms)].filter((p) => p in NAME).slice(0, 5);
  if (!platforms.length) throw new Error("Choose at least one account first.");
  const notes: string[] = [];

  const [look, samples, localPosts] = await Promise.all([
    timed(
      "media",
      within(lookAtMedia(userId, input.mediaIds), 150_000, "Analysing the video").catch((e): MediaLook => ({ images: [], transcript: "", facts: "", notes: [errorMessage(e)] })),
    ),
    timed("past posts", pastSamples(userId, input.accountIds, notes)),
    prisma.post.findMany({
      where: { userId, status: "PUBLISHED", publishedAt: { not: null } },
      orderBy: { publishedAt: "desc" },
      take: 40,
      select: { message: true, postType: true },
    }),
  ]);
  const vision = await timed("vision", within(describeMedia(userId, look), 120_000, "The vision model").catch((e) => {
    notes.push(errorMessage(e));
    return { text: "", model: "" };
  }));
  notes.push(...look.notes);
  const learned = learn(samples, platforms);
  const formats = localPosts.reduce<Record<string, number>>((m, p) => ({ ...m, [p.postType]: (m[p.postType] ?? 0) + 1 }), {});
  if (localPosts.length) learned.summary.push(`Published from this app: ${Object.entries(formats).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(", ")}.`);

  const draft = (p: Platform) => (input.overrides[p]?.trim() || input.message).trim();
  const drafts = platforms.map((p) => `${NAME[p]} draft: """${draft(p).slice(0, 2000)}"""`).join("\n");
  const prompt = `Improve a social media post (${input.postType === "REEL" ? "a short vertical video: Reel / YouTube Short" : input.postType === "STORY" ? "a Story" : "a feed post"}) for: ${platforms.map((p) => NAME[p]).join(", ")}.
${drafts}
Media: ${look.facts || "none"}.
${vision.text ? `What the media shows: ${vision.text}` : ""}
${look.transcript ? `Speech in the video: "${look.transcript.slice(0, 2500)}"` : ""}
What worked for this creator before:
${learned.summary.map((s) => `- ${s}`).join("\n")}

Rules: write in the SAME language and script as the draft (Hindi in Devanagari stays Devanagari; Hinglish stays Hinglish; if there is no draft, use the language of the speech/on-screen text). Viral but honest: a scroll-stopping hook, value in the body, one clear call to action. Never invent facts, prices, dates or claims not in the draft or media. Lean on topics, formats, lengths and hashtags that performed best above.
${platforms.map((p) => `- ${RULES[p]}`).join("\n")}

Reply with JSON only:
{"language":"name of the language","mediaSummary":"one sentence on what the media is about","insights":["2-4 short tips drawn from the past performance"],
"platforms":{${platforms.map((p) => `"${p}":{"hook":"first line","body":"main text","cta":"call to action","hashtags":["#tag",...],"keywords":["search keyword",...]}`).join(",")}}${
    platforms.includes("YOUTUBE")
      ? `,
"youtube":{"title":"max 90 chars, main keyword early, curiosity, no clickbait lies${input.postType === "REEL" ? ", end with #Shorts" : ""}","description":"full SEO description: 2-line hook with keywords, details, timestamps only if obvious, subscribe CTA, 3-5 hashtags at the end","tags":["10-20 search tags, Hindi and English variants, broad to specific"],"hashtags":["#tag","#tag","#tag"]}`
      : ""
  }}`;

  const raw = await timed(
    "writing",
    within(
      generateOnce({ userId, tag: "compose-enhance", system: "You are a senior social media growth strategist and SEO copywriter for Indian creators. Reply with valid JSON only.", prompt, maxOutputTokens: 3500 }),
      150_000,
      "The writing model",
    ),
  );
  let j: Record<string, unknown>;
  try {
    j = extractJson(raw) as Record<string, unknown>;
  } catch {
    // One retry: free models sometimes wrap or cut JSON.
    j = extractJson(
      await within(generateOnce({ userId, tag: "compose-enhance", system: "Reply with valid JSON only, no prose.", prompt, maxOutputTokens: 3500 }), 120_000, "The writing model"),
    ) as Record<string, unknown>;
  }

  const pj = (j.platforms ?? {}) as Record<string, Record<string, unknown>>;
  const result: EnhanceResult = {
    language: str(j.language, 40),
    mediaSummary: str(j.mediaSummary, 400) || vision.text.slice(0, 400),
    insights: list(j.insights, 4).map((x) => x.slice(0, 240)),
    platforms: platforms.map((p) => {
      const o = pj[p] ?? {};
      const max = p === "INSTAGRAM" ? PLATFORM_LIMITS.INSTAGRAM.hashtagMax : p === "THREADS" ? 1 : p === "YOUTUBE" ? 15 : 10;
      const hashtags = tagify(list(o.hashtags, 40)).slice(0, max);
      const hook = str(o.hook, 400);
      const body = str(o.body, 2000);
      const cta = str(o.cta, 300);
      let text = [hook, body, cta].filter(Boolean).join("\n\n");
      if (hashtags.length) text += `\n\n${hashtags.join(" ")}`;
      if (p === "THREADS") text = text.slice(0, PLATFORM_LIMITS.THREADS.textMax);
      return { platform: p, hook, body, cta, text: text.trim(), hashtags, keywords: list(o.keywords, 15).map((k) => k.slice(0, 60)), times: upcomingTimes(p, learned.bestHours[p]), timesFromData: !!learned.bestHours[p]?.hours.length };
    }),
    notes,
    model: vision.model ? `vision: ${vision.model}` : "",
  };
  if (platforms.includes("YOUTUBE")) {
    // Free models sometimes nest this block under platforms.YOUTUBE or leave it out: fall back to the YouTube copy.
    const y = (j.youtube ?? pj.YOUTUBE?.youtube ?? {}) as Record<string, unknown>;
    const yp = result.platforms.find((p) => p.platform === "YOUTUBE");
    let title = (str(y.title, 100) || yp?.hook || "")
      .replace(/[<>]/g, "")
      .replace(/(^|\s)#shorts(?!\w)/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (input.postType === "REEL" && title) title = `${title.length > 91 ? `${title.slice(0, 90).trimEnd()}…` : title} #Shorts`;
    const hashtags = tagify(list(y.hashtags, 15)).slice(0, 15);
    result.youtube = {
      title: title.slice(0, 100),
      description: (str(y.description, 4900) || yp?.text || "").replace(/[<>]/g, ""),
      tags: fitYtTags([...list(y.tags, 40), ...(yp?.keywords ?? []), ...(hashtags.length ? hashtags : (yp?.hashtags ?? []))]),
      hashtags: hashtags.length ? hashtags : (yp?.hashtags ?? []).slice(0, 5),
    };
  }
  if (!result.platforms.some((p) => p.text)) throw new Error("The AI answer was empty. Try again.");
  return result;
}
