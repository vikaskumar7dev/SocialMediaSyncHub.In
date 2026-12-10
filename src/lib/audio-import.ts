import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { prisma } from "@/lib/db";
import { createId } from "@/lib/ids";
import { saveMediaFile, serializeMedia } from "@/lib/media";
import { getSandbox, runInSandbox, sandboxConfigured } from "@/lib/media-sandbox";
import { localYtdlp } from "@/lib/clips/local-download";
import { getYoutubeCookies } from "@/lib/clips/cookies";
import { ACTIONS, logActivity } from "@/lib/meta/activity";
import { UPLOAD_LIMITS, formatBytes } from "@/lib/meta/rules";

/**
 * "Import audio from a link" for story series: YouTube or any page yt-dlp knows (1000+ sites), or a direct
 * audio/video file link. The sound is saved to the user's uploads as a mono MP3 (96 kb/s, enough for narration),
 * so it can be transcribed, split and rendered like an uploaded recording.
 *
 * Downloads run on this computer when yt-dlp is installed here (YouTube accepts home connections; cloud servers
 * are usually blocked), otherwise in the media sandbox.
 */

export const MAX_AUDIO_MINUTES = 180;
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const isYouTube = (url: string) => {
  try {
    return /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
};

function run(file: string, args: string[], timeoutMs: number) {
  return new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (e, out, err) => {
      const code = e ? (typeof (e as { code?: unknown }).code === "number" ? (e as { code: number }).code : 1) : 0;
      resolve({ code, out: String(out ?? ""), err: String(err ?? "") || (e && !err ? e.message : "") });
    });
  });
}

/** yt-dlp's error in words a person can act on. */
function problem(err: string, youtube: boolean, usedCookies: boolean) {
  const e = err.toLowerCase();
  if (e.includes("sign in to confirm") || e.includes("not a bot")) {
    return usedCookies
      ? "YouTube rejected your saved cookies. Export a fresh cookies.txt and save it again on the Clips page."
      : "YouTube blocked this download. Add your YouTube cookies on the Clips page (YouTube sign-in), or download the audio yourself and upload it.";
  }
  if (e.includes("private video") || e.includes("members-only") || e.includes("login required") || e.includes("requires authentication"))
    return "This video needs a login (private, members-only or age-restricted). Download it yourself and upload the file.";
  if (e.includes("unsupported url")) return "That link has no audio or video we can read. Use the video's own page or a direct file link.";
  if (e.includes("http error 404")) return "Nothing was found at that link (404).";
  if (e.includes("http error 403"))
    return youtube
      ? "YouTube refused the download (403). Try again later, add your YouTube cookies on the Clips page, or upload the file."
      : "The site refused the download (403). Upload the file instead.";
  const line = err
    .split("\n")
    .filter((l) => /error/i.test(l))
    .pop()
    ?.replace(/^ERROR:\s*/i, "")
    .slice(0, 200);
  return `Couldn't download the audio: ${line || "unknown error"}`;
}

type Got = { mp3: Buffer; title: string | null; duration: number | null };

/** On this computer: yt-dlp (best audio only) + local ffmpeg. Returns null when either isn't installed. */
async function downloadHere(url: string, cookies: string | null): Promise<Got | null> {
  const cmd = await localYtdlp();
  if (!cmd) return null;
  const ff = await run("ffmpeg", ["-version"], 15_000);
  if (ff.code !== 0) return null;
  const dir = await mkdtemp(path.join(os.tmpdir(), "audio-dl-"));
  try {
    const base = [...cmd.pre, "--no-playlist", "--no-warnings", "--js-runtimes", "node"];
    if (cookies) {
      await writeFile(path.join(dir, "cookies.txt"), cookies, { mode: 0o600 });
      base.push("--cookies", path.join(dir, "cookies.txt"));
    }
    const info = await run(cmd.file, [...base, "-J", url], 120_000);
    if (info.code !== 0) throw new Error(problem(info.err || info.out, isYouTube(url), !!cookies));
    let meta: { title?: string; is_live?: boolean; duration?: number } = {};
    try {
      meta = JSON.parse(info.out);
    } catch {}
    if (meta.is_live) throw new Error("That's a live stream. Use the recording once the stream has ended.");
    if (meta.duration && meta.duration > MAX_AUDIO_MINUTES * 60) throw new Error(`The audio is longer than ${MAX_AUDIO_MINUTES / 60} hours.`);
    const dl = await run(cmd.file, [...base, "-f", "bestaudio/best", "--max-filesize", "1000M", "-o", path.join(dir, "src.%(ext)s"), url], 900_000);
    const name = (await readdir(dir)).find((f) => f.startsWith("src.") && !/\.(part|ytdl|temp)$/i.test(f));
    if (!name) throw new Error(problem(dl.err || "Nothing was downloaded.", isYouTube(url), !!cookies));
    const out = path.join(dir, "audio.mp3");
    const conv = await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path.join(dir, name), "-vn", "-ac", "1", "-ar", "44100", "-b:a", "96k", "-t", String(MAX_AUDIO_MINUTES * 60), out], 900_000);
    if (conv.code !== 0 || (await stat(out).catch(() => null))?.size === undefined) throw new Error(`Couldn't convert the download to MP3: ${conv.err.slice(-200)}`);
    const probe = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out], 30_000);
    const duration = Number(probe.out.trim()) || meta.duration || null;
    return { mp3: await readFile(out), title: meta.title ?? null, duration };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** In the media sandbox: direct file (curl) or yt-dlp, then ffmpeg to MP3. */
async function downloadInSandbox(url: string, cookies: string | null): Promise<Got> {
  if (!sandboxConfigured()) throw new Error("Downloading from links needs yt-dlp on this computer or the media sandbox (VERCEL_OIDC_TOKEN).");
  const dir = `/data/jobs/audio-${createId()}`;
  const env: Record<string, string> = cookies ? { YTC: cookies } : {};
  const ck = cookies ? `CK=$(mktemp) && trap 'rm -f "$CK"' EXIT && printf '%s' "$YTC" > "$CK" && ` : "";
  const ytdlp = `${ck}PATH="$HOME/.local/bin:$PATH" yt-dlp --no-playlist --no-warnings --js-runtimes node${cookies ? ' --cookies "$CK"' : ""}`;
  try {
    await runInSandbox(`mkdir -p ${q(dir)}`, { timeoutMs: 30_000 });
    const hasAudio = async () => (await runInSandbox(`cd ${q(dir)} && ffprobe -v error -select_streams a:0 -show_entries stream=codec_type -of csv=p=0 src.bin`, { timeoutMs: 30_000 })).out.includes("audio");
    let title: string | null = null;
    const direct = await runInSandbox(`cd ${q(dir)} && curl -fsSL --max-time 600 --max-filesize 1000000000 -o src.bin ${q(url)}`, { timeoutMs: 620_000 });
    if (direct.code !== 0 || !(await hasAudio())) {
      const info = await runInSandbox(`cd ${q(dir)} && ${ytdlp} -J ${q(url)}`, { timeoutMs: 120_000, env });
      if (info.code !== 0) throw new Error(problem(info.err, isYouTube(url), !!cookies));
      let meta: { title?: string; is_live?: boolean; duration?: number } = {};
      try {
        meta = JSON.parse(info.out);
      } catch {}
      if (meta.is_live) throw new Error("That's a live stream. Use the recording once the stream has ended.");
      if (meta.duration && meta.duration > MAX_AUDIO_MINUTES * 60) throw new Error(`The audio is longer than ${MAX_AUDIO_MINUTES / 60} hours.`);
      title = meta.title ?? null;
      const dl = await runInSandbox(`cd ${q(dir)} && rm -f src.* && ${ytdlp} -f 'bestaudio/best' --max-filesize 1000M -o 'src.bin' ${q(url)}`, { timeoutMs: 900_000, env });
      if (!(await hasAudio())) throw new Error(problem(dl.err || "Nothing was downloaded.", isYouTube(url), !!cookies));
    }
    const conv = await runInSandbox(
      `cd ${q(dir)} && ffmpeg -hide_banner -loglevel error -y -i src.bin -vn -ac 1 -ar 44100 -b:a 96k -t ${MAX_AUDIO_MINUTES * 60} audio.mp3 && ffprobe -v error -show_entries format=duration -of csv=p=0 audio.mp3`,
      { timeoutMs: 900_000 },
    );
    if (conv.code !== 0) throw new Error(`Couldn't convert the download to MP3: ${conv.err.slice(-200)}`);
    const mp3 = await (await getSandbox()).readFileToBuffer({ path: `${dir}/audio.mp3` });
    if (!mp3?.length) throw new Error("The converted MP3 is empty.");
    return { mp3, title, duration: Number(conv.out.trim().split("\n").pop()) || null };
  } finally {
    await runInSandbox(`rm -rf ${q(dir)}`, { timeoutMs: 30_000 }).catch(() => undefined);
  }
}

export async function importAudioFromUrl(userId: string, rawUrl: string) {
  const url = rawUrl.trim();
  if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) throw new Error("Paste a link starting with http:// or https://");
  const cookies = isYouTube(url) ? await getYoutubeCookies(userId).catch(() => null) : null;
  const got = (await downloadHere(url, cookies)) ?? (await downloadInSandbox(url, cookies));

  if (got.mp3.length > UPLOAD_LIMITS.videoMaxBytes) throw new Error(`The MP3 is ${formatBytes(got.mp3.length)}; files can be at most ${formatBytes(UPLOAD_LIMITS.videoMaxBytes)}.`);
  const used = await prisma.media.aggregate({ where: { userId }, _sum: { size: true } });
  if ((used._sum.size ?? 0) + got.mp3.length > UPLOAD_LIMITS.userQuotaBytes) {
    throw new Error(`Storage limit reached (${formatBytes(UPLOAD_LIMITS.userQuotaBytes)}). Delete old uploads first.`);
  }
  const id = createId();
  await saveMediaFile(userId, id, "mp3", got.mp3, "audio/mpeg");
  const name = `${(got.title ?? "Imported audio").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240) || "Imported audio"}.mp3`;
  const media = await prisma.media.create({
    data: { id, userId, kind: "VIDEO", mime: "audio/mpeg", ext: "mp3", size: got.mp3.length, width: null, height: null, duration: got.duration, originalName: name },
  });
  await logActivity({ userId, action: ACTIONS.MEDIA_UPLOAD, detail: `${media.originalName} (${formatBytes(media.size)}, from a link)` });
  return serializeMedia(media);
}
