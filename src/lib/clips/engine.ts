import "server-only";
import { prisma } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { createId } from "@/lib/ids";
import { generateOnce } from "@/lib/ai";
import { getSandbox, runInSandbox } from "@/lib/media-sandbox";
import { getYoutubeCookies, markYoutubeCookies } from "./cookies";
import { downloadLocally, localYtdlp } from "./local-download";
import { OUT_SIZE, clipAss, decideLayout, edgeSampleCmd, pictureFilter } from "./layout";
import { inspectUpload, readMediaAsBlob, saveMediaFile } from "@/lib/media";
import { errorMessage } from "@/lib/meta/graph";
import { UPLOAD_LIMITS, formatBytes } from "@/lib/meta/rules";
import type { Prisma } from "@/generated/prisma/client";
import { MAX_SOURCE_MINUTES, fmtTime, type Clip, type ClipOptions, type ClipSegment, type ClipStatus } from "./types";

/**
 * Long video → short clips. Stages (each a durable workflow step, see src/workflows/clip-video.ts):
 *   1. prepare     download/copy the source into the media sandbox, probe it, extract compact audio
 *   2. transcribe  speech-to-text with the user's Groq (free tier) or OpenAI key; timestamps per sentence
 *   3. analyze     AI picks the most engaging, self-contained moments (or natural pauses when there's no transcript)
 *   4. cut         ffmpeg cuts each clip, reframes it (9:16 etc.) and burns in captions; saved to the media library
 * Video work happens inside the Vercel Sandbox, never on the app server.
 */

const workdir = (jobId: string) => `/vercel/sandbox/clips/${jobId}`;
const CHUNK_SECONDS = 600; // audio chunks for transcription (~2.4 MB each at 32 kbps)

async function update(jobId: string, data: { status?: ClipStatus; progress?: number; message?: string } & Record<string, unknown>) {
  await prisma.clipJob.update({ where: { id: jobId }, data: data as Prisma.ClipJobUpdateInput });
}

/** Runs a shell script in the media sandbox. `env` passes secrets (e.g. the proxy) without putting them in the command text. */
async function sh(script: string, opts: { timeoutMs?: number; sudo?: boolean; env?: Record<string, string> } = {}) {
  return runInSandbox(script, opts);
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export async function failJob(jobId: string, error: string) {
  await update(jobId, { status: "FAILED", error: error.slice(0, 1000), message: "Failed", finishedAt: new Date() });
  await sh(`rm -rf ${q(workdir(jobId))}`).catch(() => undefined);
}

// ─── 1. Prepare ──────────────────────────────────────────────────────────

/** Prefer a newer yt-dlp installed with YTDLP_UPDATE=pip (in ~/.local/bin) over the Ubuntu package. */
const YTDLP = `PATH="$HOME/.local/bin:$PATH" yt-dlp`;

const BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const MAX_BYTES = 500 * 1024 * 1024;

/** Share links that have a direct-download form. */
function directForm(raw: string) {
  try {
    const u = new URL(raw);
    const h = u.hostname.replace(/^www\./, "");
    const drive = raw.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=)([\w-]{10,})/);
    if (drive) return `https://drive.usercontent.google.com/download?id=${drive[1]}&export=download&confirm=t`;
    if (h.endsWith("dropbox.com")) {
      u.searchParams.set("dl", "1");
      return u.toString();
    }
    if (h === "1drv.ms" || h.endsWith("onedrive.live.com")) return raw.includes("download=1") ? raw : `${raw}${raw.includes("?") ? "&" : "?"}download=1`;
  } catch {}
  return raw;
}

async function hasVideoStream(dir: string) {
  const r = await sh(`cd ${q(dir)} && test -s source.video && ffprobe -v error -select_streams v:0 -show_entries stream=codec_type -of csv=p=0 source.video`);
  return r.code === 0 && r.out.includes("video");
}

// ─── Download proxy (YouTube blocks cloud servers) ───────────────────────

const isYouTube = (url: string) => {
  try {
    return /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
};

/**
 * YTDLP_PROXY (e.g. http://user:pass@host:port or socks5://…): a residential proxy for yt-dlp. Used for YouTube links
 * only (proxies bill per GB), or for every yt-dlp download with YTDLP_PROXY_ALL=1.
 */
export function proxyFor(url: string): string | null {
  const p = process.env.YTDLP_PROXY?.trim();
  if (!p || !/^(https?|socks5h?|socks4a?):\/\/\S+$/i.test(p)) return null;
  return process.env.YTDLP_PROXY_ALL === "1" || isYouTube(url) ? p : null;
}
export const youtubeProxyConfigured = () => !!proxyFor("https://www.youtube.com/");

/** yt-dlp's error, translated into something a person can act on. */
function ytdlpProblem(err: string, usedProxy = false, usedCookies = false, youtube = false) {
  const e = err.toLowerCase();
  if (usedProxy && (e.includes("unable to connect to proxy") || e.includes("proxyerror") || e.includes("407") || e.includes("proxy authentication"))) {
    return "Couldn't connect through the download proxy (YTDLP_PROXY). Check its address, username, password and balance.";
  }
  if (e.includes("sign in to confirm") || e.includes("not a bot")) {
    if (usedCookies) {
      return "YouTube rejected your saved cookies (they may have expired or been signed out). Export a fresh cookies.txt in a private window and save it again on the Clips page.";
    }
    return usedProxy
      ? "YouTube still blocked this download through the proxy. Add your YouTube cookies on the Clips page, try again, or upload the file."
      : "YouTube blocks downloads from cloud servers. Add your YouTube cookies on the Clips page (YouTube sign-in), or download the video from YouTube Studio and upload the file.";
  }
  if (
    e.includes("private video") ||
    e.includes("login required") ||
    e.includes("requires authentication") ||
    e.includes("members-only") ||
    e.includes("log in")
  ) {
    return "This video needs a login (private, members-only or age-restricted). Download it yourself and upload the file.";
  }
  if (e.includes("unsupported url")) return "That page has no video we can read. Use the video's own page, a direct file link, or upload the file.";
  if (e.includes("larger than max-filesize") || e.includes("file is larger")) return "The video is larger than 500 MB.";
  if (e.includes("http error 403") && youtube) {
    return usedCookies
      ? "YouTube refused the video stream (403) even with your cookies. The server's yt-dlp may be out of date (set YTDLP_UPDATE=pip), or YouTube is blocking this server. Try again later, or upload the file."
      : "YouTube refused the video stream (403). YouTube blocks most downloads from cloud servers: add your YouTube cookies on the Clips page, keep yt-dlp current (YTDLP_UPDATE=pip), or upload the file.";
  }
  if (e.includes("http error 403"))
    return "The site refused the download (403). The link may need a login, may have expired, or the site blocks automated downloads. Upload the file instead.";
  if (e.includes("http error 404")) return "The video wasn't found (404). Check the link.";
  if (e.includes("geo") && e.includes("restrict")) return "This video isn't available in the server's region.";
  return `Couldn't download the video: ${
    err
      .split("\n")
      .filter((l) => /error/i.test(l))
      .pop()
      ?.replace(/^ERROR:\s*/i, "")
      .slice(0, 200) || "unknown error"
  }`;
}

/**
 * Gets a video from any link into `${dir}/source.video` (inside the sandbox):
 *   1. direct download with browser headers (direct files, Drive/Dropbox/OneDrive share links),
 *   2. otherwise yt-dlp (YouTube, Twitch, TikTok, Vimeo, Facebook, X, Kick, Dailymotion… 1000+ sites),
 *      recording `liveMinutes` minutes when the link is a live stream.
 * Returns the video's title when the site provides one.
 */
async function downloadFromUrl(jobId: string, userId: string, dir: string, rawUrl: string, liveMinutes: number): Promise<string | null> {
  if (!/^https?:\/\//i.test(rawUrl)) throw new Error("Enter a video link starting with http:// or https://");
  const url = directForm(rawUrl);
  const origin = (() => {
    try {
      return new URL(url).origin + "/";
    } catch {
      return "";
    }
  })();

  // 1. Direct download (skips quickly when the link is an HTML page rather than a file).
  const direct = await sh(
    `cd ${q(dir)} && rm -f source.* && curl -fsSL --compressed --max-time 200 --max-filesize ${MAX_BYTES} -A ${q(BROWSER_UA)} -H 'Accept: video/*,application/octet-stream;q=0.9,*/*;q=0.8' -H 'Accept-Language: en-US,en;q=0.9' -e ${q(origin)} -o source.video ${q(url)}`,
    { timeoutMs: 230_000 },
  );
  if (direct.code === 0 && (await hasVideoStream(dir))) return null;
  if (direct.err.includes("maximum file size")) throw new Error("The video is larger than 500 MB.");

  // 2. yt-dlp: first read the metadata (title, live or not), then download or record.
  //    The proxy (if any) is passed as $YTP in the environment, never written into the command.
  //    YouTube sign-in cookies (if saved) go in as $YTC, are written to a temp file and removed when the command ends.
  const proxy = proxyFor(rawUrl);
  const cookies = isYouTube(rawUrl) ? await getYoutubeCookies(userId) : null;
  const env: Record<string, string> = {};
  if (proxy) env.YTP = proxy;
  if (cookies) env.YTC = cookies;
  const pre = cookies ? `CK=$(mktemp) && trap 'rm -f "$CK"' EXIT && printf '%s' "$YTC" > "$CK" && ` : "";
  const ytdlp = `${pre}${YTDLP}${proxy ? ' --proxy "$YTP"' : ""}${cookies ? ' --cookies "$CK"' : ""}`;
  const how = [cookies && "signed in", proxy && "through the proxy"].filter(Boolean).join(", ");
  const fail = (err: string) => {
    const msg = ytdlpProblem(err, !!proxy, !!cookies, isYouTube(rawUrl));
    if (cookies) void markYoutubeCookies(userId, /cookies/i.test(msg) ? msg : null).catch(() => undefined);
    return new Error(msg);
  };

  // 2a. Self-hosted / dev: download on this computer (a home connection YouTube accepts), then copy into the sandbox.
  if (await localYtdlp()) {
    await update(jobId, { message: `Reading the video page on this computer${cookies ? " (signed in)" : ""}…` });
    const local = await downloadLocally(rawUrl, { cookies, maxMinutes: MAX_SOURCE_MINUTES, onStage: (m) => update(jobId, { message: m }) });
    if (local.ok) {
      await update(jobId, { message: "Sending the video to the editor…" });
      const sbx = await getSandbox();
      await sbx.writeFiles([{ path: `${dir}/source.video`, content: local.file }]);
      if (!(await hasVideoStream(dir))) throw new Error("The downloaded file has no video stream.");
      if (cookies) await markYoutubeCookies(userId, null).catch(() => undefined);
      return local.title;
    }
    if (/longer than/i.test(local.err)) throw new Error(local.err);
    // Live streams are recorded by the sandbox below; other failures fall back to the sandbox download too,
    // except YouTube, where the local error is the more useful one.
    if (!local.live && isYouTube(rawUrl)) throw fail(local.err);
  }
  await update(jobId, { message: `Reading the video page${how ? ` (${how})` : ""}…` });
  const info = await sh(`cd ${q(dir)} && rm -f source.* && ${ytdlp} --no-playlist --no-warnings --js-runtimes node -J ${q(rawUrl)}`, { timeoutMs: 120_000, env });
  if (info.code !== 0) {
    // A plain file link the host refused (e.g. 403) isn't a "site" yt-dlp knows: report the HTTP refusal instead.
    const http = direct.err.match(/returned error: (\d{3})/)?.[1];
    if (http && /unsupported url/i.test(info.err)) throw new Error(ytdlpProblem(`HTTP Error ${http}`));
    throw fail(info.err);
  }
  let meta: { title?: string; is_live?: boolean; duration?: number } = {};
  try {
    meta = JSON.parse(info.out);
  } catch {}

  if (meta.is_live) {
    const minutes = Math.max(1, Math.min(30, liveMinutes));
    await update(jobId, { message: `Recording ${minutes} minute${minutes === 1 ? "" : "s"} of the live stream…` });
    const rec = await sh(
      `cd ${q(dir)} && ${pre}S=$(${YTDLP}${proxy ? ' --proxy "$YTP"' : ""}${cookies ? ' --cookies "$CK"' : ""} --no-playlist --no-warnings --js-runtimes node -g -f 'best[height<=1080]/best' ${q(rawUrl)} | head -1) && ffmpeg -hide_banner -loglevel error -y ${proxy && /^https?:/i.test(proxy) ? '-http_proxy "$YTP" ' : ""}-i "$S" -t ${minutes * 60} -c copy -f mp4 source.video`,
      { timeoutMs: (minutes * 60 + 90) * 1000, env },
    );
    if (rec.code !== 0 || !(await hasVideoStream(dir))) throw fail(rec.err || "Recording the live stream failed.");
    return meta.title ?? null;
  }

  if (meta.duration && meta.duration > MAX_SOURCE_MINUTES * 60) throw new Error(`The video is longer than ${MAX_SOURCE_MINUTES} minutes.`);
  await update(jobId, { message: "Downloading the video…" });
  const dl = await sh(
    `cd ${q(dir)} && ${ytdlp} --no-playlist --no-warnings --js-runtimes node --max-filesize 500M -f 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/b' --merge-output-format mp4 -o 'source.%(ext)s' ${q(rawUrl)} && F=$(ls source.* | head -1) && [ "$F" != source.video ] && mv "$F" source.video; true`,
    { timeoutMs: 280_000, env },
  );
  if (!(await hasVideoStream(dir))) throw fail(dl.err || "No video was downloaded.");
  if (cookies) await markYoutubeCookies(userId, null).catch(() => undefined);
  return meta.title ?? null;
}

export async function prepareSource(jobId: string): Promise<boolean> {
  const job = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status === "FAILED" || job.status === "DONE") return false;
  const dir = workdir(jobId);
  try {
    await update(jobId, { status: "DOWNLOADING", progress: 5, message: "Getting the video…" });
    await sh(`mkdir -p ${q(dir)}`);
    if (job.sourceMediaId) {
      const media = await prisma.media.findFirst({ where: { id: job.sourceMediaId, userId: job.userId } });
      if (!media) throw new Error("The uploaded video was deleted.");
      const sbx = await getSandbox();
      await sbx.writeFiles([{ path: `${dir}/source.${media.ext}`, content: Buffer.from(await (await readMediaAsBlob(media)).arrayBuffer()) }]);
      await sh(`cd ${q(dir)} && mv source.* source.video`);
    } else {
      const title = await downloadFromUrl(jobId, job.userId, dir, job.sourceUrl ?? "", (job.options as ClipOptions).liveMinutes ?? 10);
      // Use the real video title when the job only had one derived from the URL.
      if (title && (job.title === "Video" || job.sourceUrl?.includes(job.title))) await update(jobId, { title: title.slice(0, 200) });
    }

    const probe = await sh(`cd ${q(dir)} && ffprobe -v error -show_entries format=duration:stream=codec_type -of json source.video`);
    let duration = 0;
    let hasVideo = false;
    let hasAudio = false;
    try {
      const j = JSON.parse(probe.out) as { format?: { duration?: string }; streams?: { codec_type?: string }[] };
      duration = Number(j.format?.duration ?? 0);
      hasVideo = !!j.streams?.some((s) => s.codec_type === "video");
      hasAudio = !!j.streams?.some((s) => s.codec_type === "audio");
    } catch {}
    if (!hasVideo) throw new Error("That link isn't a video file. Use a direct link to an MP4/MOV/WebM file, or upload the video.");
    if (duration < 10) throw new Error("The video is too short to clip.");
    if (duration > MAX_SOURCE_MINUTES * 60) throw new Error(`The video is longer than ${MAX_SOURCE_MINUTES} minutes.`);

    if (hasAudio) {
      const a = await sh(
        `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i source.video -vn -ac 1 -ar 16000 -b:a 32k -f segment -segment_time ${CHUNK_SECONDS} -reset_timestamps 1 audio_%03d.mp3 && ls audio_*.mp3 | wc -l`,
      );
      if (a.code !== 0) throw new Error(`Couldn't read the audio: ${a.err.slice(-160)}`);
    }
    await update(jobId, { durationSec: duration, progress: 20, message: hasAudio ? "Video ready" : "Video ready (no audio track)" });
    return true;
  } catch (e) {
    await failJob(jobId, errorMessage(e));
    return false;
  }
}

// ─── 2. Transcribe ───────────────────────────────────────────────────────

export async function transcriber(userId: string) {
  const keys = await prisma.aiProviderKey.findMany({ where: { userId, provider: { in: ["groq", "openai"] } }, orderBy: { createdAt: "asc" } });
  const key = keys.find((k) => k.provider === "groq") ?? keys.find((k) => k.provider === "openai");
  if (!key) return null;
  return key.provider === "groq"
    ? {
        url: "https://api.groq.com/openai/v1/audio/transcriptions",
        models: ["whisper-large-v3-turbo", "whisper-large-v3"],
        apiKey: decrypt(key.keyEnc),
        name: `Groq (${key.name})`,
      }
    : { url: "https://api.openai.com/v1/audio/transcriptions", models: ["whisper-1"], apiKey: decrypt(key.keyEnc), name: `OpenAI (${key.name})` };
}

/**
 * Whisper "hears" stock phrases in music, tones or silence ("Thank you.", "Thanks for watching!"). Drop segments
 * it marks as probably not speech, and those filler phrases when they stretch over many seconds.
 */
const FILLER = /^(thank you\.?|thanks( for watching)?[.!]?|you|bye\.?|\.+|\[?(music|applause|silence)\]?|subtitles? by .*|♪+)$/i;
function isHallucination(s: { start: number; end: number; no_speech_prob?: number; avg_logprob?: number }, text: string) {
  if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.5) return true;
  if (FILLER.test(text) && s.end - s.start > 4) return true;
  return false;
}

export async function transcribe(jobId: string): Promise<boolean> {
  const job = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status === "FAILED" || job.status === "DONE") return false;
  if (job.transcript) return true; // already done in an earlier attempt
  try {
    await update(jobId, { status: "TRANSCRIBING", progress: 25, message: "Transcribing speech…" });
    const t = await transcriber(job.userId);
    const list = await sh(`cd ${q(workdir(jobId))} && ls audio_*.mp3 2>/dev/null || true`);
    const chunks = list.out.split("\n").filter(Boolean).sort();
    if (!t || !chunks.length) {
      await update(jobId, {
        progress: 40,
        message: !chunks.length
          ? "No audio: clips will be cut at regular intervals"
          : "No transcription key: clips will be cut at natural pauses, without captions",
      });
      return true;
    }
    const sbx = await getSandbox();
    const segments: ClipSegment[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const audio = await sbx.readFileToBuffer({ path: `${workdir(jobId)}/${chunks[i]}` });
      if (!audio) throw new Error("Audio chunk missing.");
      let lastErr = "";
      let ok = false;
      // Whisper often writes Hindi speech in Urdu (Arabic) script when no language is given. If that happens,
      // this chunk is transcribed again with a language hint: Hindi (Devanagari) when most words were in that script,
      // English when it was mostly English with a few Hindi words.
      let language: string | undefined;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) for (const model of t.models) {
        const form = new FormData();
        form.set("file", new Blob([new Uint8Array(audio)], { type: "audio/mpeg" }), chunks[i]);
        form.set("model", model);
        form.set("response_format", "verbose_json");
        form.append("timestamp_granularities[]", "segment");
        if (language) form.set("language", language);
        const res = await apiFetch("Transcription", t.url, { method: "POST", headers: { Authorization: `Bearer ${t.apiKey}` }, body: form }, "upload");
        const body = (await res.json().catch(() => ({}))) as {
          segments?: { start: number; end: number; text: string; no_speech_prob?: number; avg_logprob?: number }[];
          error?: { message?: string };
        };
        if (res.ok) {
          if (!language && attempt === 0) {
            const words = (body.segments ?? []).flatMap((x) => x.text.split(/s+/)).filter(Boolean);
            const arabic = words.filter((w) => /[؀-ۿ]/.test(w)).length;
            if (arabic >= 2 && arabic / Math.max(1, words.length) > 0.02) {
              language = arabic / words.length > 0.35 ? "hi" : "en";
              break; // retry this chunk with the hint
            }
          }
          for (const s of body.segments ?? []) {
            const text = s.text.trim();
            if (!text || isHallucination(s, text)) continue;
            segments.push({ start: s.start + i * CHUNK_SECONDS, end: s.end + i * CHUNK_SECONDS, text });
          }
          ok = true;
          break;
        }
        lastErr = res.status === 401 ? "the API key was rejected" : (body.error?.message ?? `HTTP ${res.status}`);
        if (res.status !== 404 && !/model/i.test(lastErr)) break; // only try the next model when this one doesn't exist
      }
      if (!ok) throw new Error(`Transcription with ${t.name} failed: ${lastErr.slice(0, 200)}`);
      await update(jobId, { progress: 25 + Math.round(((i + 1) / chunks.length) * 20), message: `Transcribed ${i + 1}/${chunks.length}` });
    }
    await update(jobId, {
      transcript: segments as unknown as Prisma.InputJsonValue,
      progress: 45,
      message: `Transcribed ${segments.length} sentences with ${t.name}`,
    });
    return true;
  } catch (e) {
    await failJob(jobId, errorMessage(e));
    return false;
  }
}

// ─── 3. Analyze ──────────────────────────────────────────────────────────

/** Moves a time to the nearest segment boundary so clips start/end on whole sentences. */
function snap(t: number, segs: ClipSegment[], edge: "start" | "end") {
  let best = t;
  let dist = Infinity;
  for (const s of segs) {
    const v = edge === "start" ? s.start : s.end;
    const d = Math.abs(v - t);
    if (d < dist) {
      dist = d;
      best = v;
    }
  }
  return dist <= 8 ? best : t;
}

function normalize(clips: Partial<Clip>[], o: ClipOptions, duration: number, segs: ClipSegment[]): Clip[] {
  const out: Clip[] = [];
  for (const c of clips) {
    let start = Math.max(0, Number(c.start));
    let end = Math.min(duration, Number(c.end));
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (segs.length) {
      start = snap(start, segs, "start");
      end = snap(end, segs, "end");
    }
    if (end - start < o.minSeconds) end = Math.min(duration, start + o.minSeconds);
    if (end - start > o.maxSeconds) end = start + o.maxSeconds;
    if (end - start < Math.min(5, o.minSeconds)) continue;
    if (out.some((x) => start < x.end && end > x.start)) continue; // no overlaps
    out.push({
      start: Math.round(start * 10) / 10,
      end: Math.round(end * 10) / 10,
      title: String(c.title ?? "").slice(0, 120) || `Clip ${out.length + 1}`,
      hook: String(c.hook ?? "").slice(0, 300),
      headline: String(c.headline ?? "").slice(0, 80) || undefined,
      ending: String(c.ending ?? "").slice(0, 90) || undefined,
      reason: String(c.reason ?? "").slice(0, 300),
      score: Math.max(1, Math.min(100, Math.round(Number(c.score) || 50))),
    });
    if (out.length >= o.count) break;
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Without a transcript: start clips right after natural pauses, spread across the video. */
async function pauseBasedClips(jobId: string, o: ClipOptions, duration: number): Promise<Partial<Clip>[]> {
  const r = await sh(
    `cd ${q(workdir(jobId))} && ffmpeg -hide_banner -nostats -i source.video -vn -af silencedetect=noise=-30dB:d=0.5 -f null - 2>&1 | grep -o 'silence_end: [0-9.]*' | cut -d' ' -f2`,
    { timeoutMs: 180_000 },
  );
  const pauses = r.out
    .split("\n")
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  const length = Math.min(o.maxSeconds, Math.max(o.minSeconds, Math.round((o.minSeconds + o.maxSeconds) / 2)));
  const slot = duration / o.count;
  return Array.from({ length: o.count }, (_, i) => {
    const target = i * slot + Math.max(0, (slot - length) / 2);
    // The pause nearest to this slot's target (within the slot), so each clip starts on a fresh sentence/beat.
    const near = pauses
      .filter((p) => p >= i * slot - length / 2 && p < Math.min((i + 1) * slot, duration - o.minSeconds))
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
    const start = near ?? target;
    return {
      start,
      end: Math.min(duration, start + length),
      title: `Clip ${i + 1}`,
      hook: "",
      reason: near !== undefined ? "Starts after a natural pause" : "Evenly spaced",
      score: 50,
    };
  });
}

export async function analyze(jobId: string): Promise<boolean> {
  const job = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status === "FAILED" || job.status === "DONE") return false;
  if (job.clips) return true;
  const o = job.options as ClipOptions;
  const duration = job.durationSec ?? 0;
  const segs = (job.transcript as ClipSegment[] | null) ?? [];
  try {
    await update(jobId, { status: "ANALYZING", progress: 50, message: segs.length ? "AI is choosing the best moments…" : "Finding natural break points…" });
    let picked: Partial<Clip>[] = [];
    if (segs.length) {
      // Compact transcript: one line per sentence with its start time, capped for the model's context.
      // The speaker's language decides the on-screen text: mostly-Hindi speech gets Hinglish in Devanagari.
      const allText = segs.map((s) => s.text).join(" ");
      const deva = (allText.match(/[ऀ-ॿ]+/g) ?? []).length;
      const latin = (allText.match(/[A-Za-z]+/g) ?? []).length;
      const langHint =
        deva > latin * 0.4
          ? 'in Hinglish like the speaker: Hindi words in Devanagari script, English tech words in English (e.g. "AI agent की ये power कोई नहीं बताता")'
          : "in the speaker's language";
      let lines = segs.map((s) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`).join("\n");
      if (lines.length > 60_000) lines = lines.slice(0, 60_000) + "\n[…transcript truncated…]";
      const answer = await generateOnce({
        task: "clips",
        tag: "clips",
        userId: job.userId,
        maxOutputTokens: 3500,
        system:
          "You are a short-form video editor. You pick the most engaging, self-contained moments from a transcript for Reels/Shorts/TikTok. Reply with JSON only, no markdown, no commentary.",
        prompt: `Video length: ${duration.toFixed(0)} seconds. Pick the ${o.count} best clips, each ${o.minSeconds}-${o.maxSeconds} seconds long, not overlapping.
A good clip: starts with a strong hook in the first 3 seconds, makes sense on its own (no missing context), ends on a complete thought, and is emotional, funny, surprising, useful or quotable.${o.focus ? `\nThe creator wants: ${o.focus.slice(0, 300)}` : ""}
Use the timestamps in seconds from the transcript; start and end on sentence boundaries.
For each clip also write on-screen text ${langHint} (no emoji):
- "headline": a scroll-stopping hook shown for the first seconds, max 7 words: a bold claim, number or question about the clip.
- "ending": a cliffhanger for the last seconds that makes viewers want the next part or follow (tease what comes next), max 8 words.
Return exactly: {"clips":[{"start":12.3,"end":48.0,"title":"short catchy title (max 8 words)","headline":"…","ending":"…","hook":"one-line caption to post with it","reason":"why it works","score":87}]} with score 1-100 (virality), best first.

Transcript (seconds):
${lines}`,
      });
      const json = answer.match(/\{[\s\S]*\}/)?.[0] ?? "{}";
      try {
        const parsed = JSON.parse(json) as { clips?: Partial<Clip>[] };
        picked = parsed.clips ?? [];
      } catch {
        picked = [];
      }
      if (!picked.length) console.warn(`[clips] AI answer had no usable clips: ${answer.slice(0, 400)}`);
    }
    let clips = normalize(picked, o, duration, segs);
    if (clips.length < Math.min(o.count, Math.floor(duration / o.minSeconds))) {
      // AI returned too few/invalid clips (or no transcript): fill with pause-based picks.
      const extra = normalize([...clips, ...(await pauseBasedClips(jobId, o, duration))], o, duration, segs);
      clips = extra;
    }
    if (!clips.length) throw new Error("Couldn't find any clips in this video.");
    await update(jobId, { clips: clips as unknown as Prisma.InputJsonValue, progress: 60, message: `Found ${clips.length} clips` });
    return true;
  } catch (e) {
    await failJob(jobId, errorMessage(e));
    return false;
  }
}

// ─── 4. Cut ──────────────────────────────────────────────────────────────

export async function cutClip(jobId: string, index: number): Promise<boolean> {
  const job = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status === "FAILED" || job.status === "DONE") return false;
  const clips = (job.clips as Clip[] | null) ?? [];
  const c = clips[index];
  if (!c || c.mediaId) return true; // done already
  const o = job.options as ClipOptions;
  const segs = (job.transcript as ClipSegment[] | null) ?? [];
  const dir = workdir(jobId);
  try {
    await update(jobId, {
      status: "CUTTING",
      progress: 60 + Math.round((index / clips.length) * 38),
      message: `Cutting clip ${index + 1} of ${clips.length}…`,
    });
    const sbx = await getSandbox();
    const aspect = OUT_SIZE[o.aspect] !== undefined ? o.aspect : "9:16";
    // Source size, then framing: measured from edge maps of frames across the clip (free, no AI call).
    const probe = await sh(`cd ${q(dir)} && ffprobe -v error -select_streams v:0 -show_entries stream=width,height,avg_frame_rate -of csv=p=0 source.video`, { timeoutMs: 30_000 });
    const [w0, h0, rate] = probe.out.trim().split(/[,\s]+/);
    const srcW = Number(w0);
    const srcH = Number(h0);
    const [fa, fb] = (rate ?? "").split("/").map(Number);
    const fps = fa && fb ? fa / fb : 30;
    const size = OUT_SIZE[aspect];
    let layout = { mode: "fill" as "fill" | "fit", focusX: 0.5 };
    if (size && srcW && srcH) {
      const framing = o.framing ?? "auto";
      let edges: Buffer = Buffer.alloc(0);
      if (framing !== "fit") {
        const m = await sh(`cd ${q(dir)} && ${edgeSampleCmd(index, c.start, c.end)}`, { timeoutMs: 90_000 });
        if (m.code === 0) edges = (await sbx.readFileToBuffer({ path: `${dir}/edges${index}.raw` })) ?? Buffer.alloc(0);
      }
      layout = decideLayout(edges, srcW / srcH, size.W / size.H, framing);
    }
    // Captions + hook headline + cliffhanger end card, rendered by libass with complex shaping (Indic scripts).
    const withText = o.hookText !== false;
    const ass = clipAss({
      aspect,
      layout,
      segs: o.captions ? segs : [],
      start: c.start,
      end: c.end,
      captions: o.captions && segs.length > 0,
      headline: withText ? c.headline || c.title : undefined,
      ending: withText ? c.ending : undefined,
      srcW: srcW || 1920,
      srcH: srcH || 1080,
    });
    await sbx.writeFiles([{ path: `${dir}/clip${index}.ass`, content: Buffer.from(ass) }]);
    // Shorts/Reels don't need more than 30 fps; halving 60 fps sources halves the encoding work.
    const graph = `${pictureFilter(aspect, layout)};[v]${fps > 31 ? "fps=30," : ""}ass=filename=clip${index}.ass:shaping=complex,format=yuv420p[out]`;
    const r = await sh(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -ss ${c.start} -to ${c.end} -i source.video -filter_complex ${q(graph)} -map '[out]' -map '0:a?' -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart clip${index}.mp4`,
      { timeoutMs: 280_000 },
    );
    if (r.code !== 0) throw new Error(r.err.split("\n").slice(-2).join(" ").slice(0, 200) || "Cutting took too long or was stopped (ffmpeg gave no error). Try again or pick shorter clips.");
    const data = await sbx.readFileToBuffer({ path: `${dir}/clip${index}.mp4` });
    if (!data?.length) throw new Error("The clip came out empty.");
    const info = inspectUpload(data);
    if (!info.ok) throw new Error(info.error);
    const used = await prisma.media.aggregate({ where: { userId: job.userId }, _sum: { size: true } });
    if ((used._sum.size ?? 0) + data.length > UPLOAD_LIMITS.userQuotaBytes)
      throw new Error(`Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}).`);
    const id = createId();
    await saveMediaFile(job.userId, id, info.ext, data, info.mime);
    await prisma.media.create({
      data: {
        id,
        userId: job.userId,
        kind: info.kind,
        mime: info.mime,
        ext: info.ext,
        size: data.length,
        width: info.width,
        height: info.height,
        duration: info.duration,
        originalName: `${
          c.title
            .replace(/[^\w\- ]+/g, "")
            .trim()
            .slice(0, 60) || `clip-${index + 1}`
        }.mp4`,
      },
    });
    clips[index] = { ...c, mediaId: id, layout: layout.mode };
  } catch (e) {
    clips[index] = { ...c, error: errorMessage(e) };
  }
  // Re-read before writing so parallel updates to other clips aren't lost.
  const fresh = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  const list = (fresh.clips as Clip[] | null) ?? clips;
  list[index] = clips[index];
  await update(jobId, { clips: list as unknown as Prisma.InputJsonValue });
  return true;
}

export async function finishJob(jobId: string) {
  const job = await prisma.clipJob.findUniqueOrThrow({ where: { id: jobId } });
  if (job.status === "FAILED" || job.status === "DONE") return;
  const clips = (job.clips as Clip[] | null) ?? [];
  const made = clips.filter((c) => c.mediaId).length;
  await sh(`rm -rf ${q(workdir(jobId))}`).catch(() => undefined);
  if (!made) return failJob(jobId, clips.find((c) => c.error)?.error ?? "No clips could be cut.");
  await update(jobId, {
    status: "DONE",
    progress: 100,
    message: `${made} clip${made === 1 ? "" : "s"} ready${made < clips.length ? ` (${clips.length - made} failed)` : ""}`,
    finishedAt: new Date(),
  });
}

export const clipCount = async (jobId: string) => (((await prisma.clipJob.findUnique({ where: { id: jobId } }))?.clips as Clip[] | null) ?? []).length;

// ─── Starting ────────────────────────────────────────────────────────────

export async function startClipJob(jobId: string) {
  try {
    const [{ start }, { clipVideoWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/clip-video")]);
    const run = await start(clipVideoWorkflow, [jobId]);
    await prisma.clipJob.update({ where: { id: jobId }, data: { workflowRunId: run.runId } });
  } catch (e) {
    console.warn("[clips] workflow unavailable, running inline:", errorMessage(e));
    void (async () => {
      if (!(await prepareSource(jobId)) || !(await transcribe(jobId)) || !(await analyze(jobId))) return;
      const n = await clipCount(jobId);
      for (let i = 0; i < n; i++) await cutClip(jobId, i);
      await finishJob(jobId);
    })();
  }
}

export { fmtTime };
