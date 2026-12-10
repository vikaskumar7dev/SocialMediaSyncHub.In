import "server-only";
import { createHash } from "node:crypto";
import { Sandbox } from "@vercel/sandbox";
import { Drive } from "@vercel/drives";
import type { MediaPreset } from "./media-presets";

/**
 * Photo/video processing with ffmpeg inside a Vercel Sandbox (an isolated microVM), so untrusted media is never
 * decoded on the app server.
 *
 *  - One named, persistent sandbox ("media-processor") is reused; ffmpeg is installed once and survives restarts.
 *  - The Vercel Drive "drive-data" is mounted at /data: job files live there, and results are cached by
 *    (file hash, preset) so repeating the same operation is instant.
 *
 * Auth: on Vercel automatic; locally VERCEL_OIDC_TOKEN in .env.local (`vercel env pull`, valid 12 hours).
 * CLI equivalent: `vercel drives get-or-create drive-data && npx sandbox create --mount drive-data:/data --connect`.
 */

const SANDBOX_NAME = process.env.MEDIA_SANDBOX_NAME || "media-processor";
const DRIVE_NAME = process.env.MEDIA_DRIVE_NAME || "drive-data";
const JOB_TIMEOUT_MS = 4.5 * 60_000;

export const sandboxConfigured = () => Boolean(process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL_TOKEN || process.env.VERCEL === "1");

let ready: Promise<Sandbox> | null = null;

/** The shared, persistent media sandbox (ffmpeg installed, drive mounted at /data). */
export async function getSandbox() {
  if (!ready) {
    ready = (async () => {
      const drive = await Drive.getOrCreate({ name: DRIVE_NAME });
      const sbx = await Sandbox.getOrCreate({
        name: SANDBOX_NAME,
        region: drive.region, // a drive can only be mounted in its own region
        mounts: { "/data": { drive: drive.name, mode: "read-write" } },
        resources: { vcpus: 2 },
        timeout: 10 * 60_000,
      });
      // Persistent sandboxes keep their filesystem, so this installs ffmpeg only the first time.
      const r = await sbx.runCommand({
        cmd: "sh",
        args: [
          "-c",
          // ffmpeg (video), yt-dlp (downloads from video sites), espeak-ng (free fallback voice): all from Ubuntu's official repository.
          "(command -v ffmpeg && command -v yt-dlp && command -v espeak-ng) >/dev/null || (DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ffmpeg yt-dlp espeak-ng >/dev/null); (command -v sox && fc-list | grep -qi montserrat) >/dev/null || (DEBIAN_FRONTEND=noninteractive apt-get install -y -qq sox fonts-roboto fonts-open-sans fonts-lato fonts-montserrat fonts-noto-core fonts-noto-color-emoji >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq fonts-bebas-neue >/dev/null 2>&1; fc-cache -f >/dev/null 2>&1; true); mkdir -p /data/jobs /data/cache && chmod 1777 /data/jobs /data/cache && find /data/cache -type f -mmin +1440 -delete; command -v ffmpeg",
        ],
        sudo: true,
      });
      if (r.exitCode !== 0) throw new Error(`Couldn't prepare the media sandbox: ${(await r.stderr()).slice(-300)}`);
      // Opt-in: Ubuntu's yt-dlp lags behind sites like Vimeo. YTDLP_UPDATE=pip installs the latest yt-dlp from PyPI
      // into the sandbox (put first on PATH). Off by default because it pulls third-party code at runtime.
      if (process.env.YTDLP_UPDATE === "pip") {
        await sbx.runCommand({
          cmd: "bash",
          args: ["-c", "python3 -m pip install --quiet --user --upgrade --break-system-packages 'yt-dlp[default]' && mkdir -p ~/.local/bin"],
        });
      }
      return sbx;
    })();
    ready.catch(() => (ready = null));
  }
  return ready;
}

/** True for connection drops (undici "fetch failed", resets, DNS hiccups), not for errors the sandbox reported. */
export function isNetworkError(e: unknown) {
  const err = e as { message?: string; cause?: { code?: string; message?: string } } | null;
  const text = `${err?.message ?? ""} ${err?.cause?.code ?? ""} ${err?.cause?.message ?? ""}`;
  return /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|UND_ERR|other side closed|network/i.test(text);
}

/**
 * Runs a bash script in the media sandbox. On a network drop it reconnects and tries again (twice), so a brief
 * blip between this server and Vercel doesn't fail a whole video job.
 */
export async function runInSandbox(
  script: string,
  opts: { timeoutMs?: number; sudo?: boolean; env?: Record<string, string> } = {},
): Promise<{ code: number; out: string; err: string }> {
  for (let attempt = 1; ; attempt++) {
    try {
      const sbx = await getSandbox();
      await sbx.extendTimeout(15 * 60_000).catch(() => undefined);
      const r = await sbx.runCommand({ cmd: "bash", args: ["-c", script], sudo: opts.sudo, env: opts.env, timeoutMs: opts.timeoutMs ?? 4 * 60_000 });
      return { code: r.exitCode ?? 1, out: (await r.stdout()).trim(), err: (await r.stderr()).trim() };
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      if (attempt >= 3) throw new Error("Couldn't reach the media sandbox (Vercel) because of a network error. Please try again in a minute.");
      ready = null; // reconnect on the next try
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

/** Center crop to an aspect ratio, then make dimensions even (needed by H.264). */
const crop = (ratio: number, maxW: number) =>
  `crop='if(gt(iw/ih,${ratio}),ih*${ratio},iw)':'if(gt(iw/ih,${ratio}),ih,iw/${ratio})',scale='min(${maxW},iw)':-2,scale='trunc(iw/2)*2':'trunc(ih/2)*2'`;

const VIDEO_OUT = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart"];

const RATIOS: Partial<Record<MediaPreset, number>> = { square: 1, portrait: 0.8, landscape: 1.91, vertical: 0.5625 };

function ffmpegArgs(preset: MediaPreset, kind: "IMAGE" | "VIDEO", input: string, output: string): string[] {
  const base = ["-hide_banner", "-loglevel", "error", "-y", "-i", input];
  if (preset === "thumbnail") return ["-hide_banner", "-loglevel", "error", "-y", "-ss", "1", "-i", input, "-frames:v", "1", "-q:v", "2", output];
  if (preset === "mp4") {
    return [...base, "-vf", "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))'", "-crf", "23", ...VIDEO_OUT, "-b:a", "128k", output];
  }
  if (preset === "compress") {
    return [...base, "-vf", "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'", "-crf", "28", ...VIDEO_OUT, "-b:a", "96k", output];
  }
  const vf = crop(RATIOS[preset]!, 1080);
  return kind === "IMAGE"
    ? [...base, "-vf", vf, "-frames:v", "1", "-q:v", "2", output]
    : [...base, "-vf", vf, "-crf", "23", ...VIDEO_OUT, "-b:a", "128k", output];
}

/** Output file type for a preset applied to a kind of media. */
export const outputExt = (preset: MediaPreset, kind: "IMAGE" | "VIDEO") => (preset === "thumbnail" || kind === "IMAGE" ? "jpg" : "mp4");

/** Runs one preset on a file and returns the result. Results are cached on the drive by content hash. */
export async function processInSandbox(
  input: Buffer,
  inExt: string,
  kind: "IMAGE" | "VIDEO",
  preset: MediaPreset,
): Promise<{ data: Buffer; ext: string; cached: boolean }> {
  const ext = outputExt(preset, kind);
  const key = createHash("sha256").update(input).update(`\0${preset}`).digest("hex").slice(0, 32);
  const cachePath = `/data/cache/${key}.${ext}`;
  const sbx = await getSandbox();

  const hit = await sbx.readFileToBuffer({ path: cachePath }).catch(() => null);
  if (hit?.length) return { data: hit, ext, cached: true };

  const dir = `/data/jobs/${key}-${Date.now().toString(36)}`;
  const inPath = `${dir}/in.${inExt}`;
  const outPath = `${dir}/out.${ext}`;
  await sbx.mkDir(dir).catch(() => undefined);
  await sbx.writeFiles([{ path: inPath, content: input }]);
  try {
    const r = await sbx.runCommand({ cmd: "ffmpeg", args: ffmpegArgs(preset, kind, inPath, outPath), timeoutMs: JOB_TIMEOUT_MS });
    if (r.exitCode !== 0) {
      const err = (await r.stderr()).trim().split("\n").slice(-2).join(" ");
      throw new Error(`ffmpeg couldn't process this file${err ? `: ${err.slice(0, 200)}` : "."}`);
    }
    await sbx.runCommand({ cmd: "cp", args: [outPath, cachePath] });
    const data = await sbx.readFileToBuffer({ path: outPath });
    if (!data?.length) throw new Error("Processing produced an empty file.");
    return { data, ext, cached: false };
  } finally {
    await sbx.runCommand({ cmd: "rm", args: ["-rf", dir] }).catch(() => undefined);
  }
}
