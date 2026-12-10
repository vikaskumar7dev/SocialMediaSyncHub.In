import "server-only";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * Local download for self-hosted / dev runs: when the app runs on your own computer (not on Vercel) and yt-dlp is
 * installed there, video pages are downloaded on this machine — over your own internet connection, which YouTube
 * accepts, unlike cloud servers — and the file is then handed to the media sandbox.
 *
 *   YTDLP_LOCAL=0        turn it off
 *   YTDLP_LOCAL_BIN=…    path to yt-dlp (default: "yt-dlp" on PATH, else "python -m yt_dlp")
 */

type Cmd = { file: string; pre: string[] };
let found: Promise<Cmd | null> | null = null;

function run(file: string, args: string[], timeoutMs: number, env?: NodeJS.ProcessEnv) {
  return new Promise<{ code: number; out: string; err: string }>((resolve) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: env ?? process.env }, (e, out, err) => {
      const code = e ? (typeof (e as { code?: unknown }).code === "number" ? ((e as { code: number }).code) : 1) : 0;
      resolve({ code, out: String(out ?? ""), err: String(err ?? "") || (e && !err ? e.message : "") });
    });
  });
}

/** Finds a working local yt-dlp (once per process). Never used on Vercel. */
export function localYtdlp(): Promise<Cmd | null> {
  if (process.env.VERCEL === "1" || process.env.YTDLP_LOCAL === "0") return Promise.resolve(null);
  found ??= (async () => {
    const tries: Cmd[] = [];
    if (process.env.YTDLP_LOCAL_BIN) tries.push({ file: process.env.YTDLP_LOCAL_BIN, pre: [] });
    tries.push({ file: "yt-dlp", pre: [] });
    for (const py of process.platform === "win32" ? ["py", "python"] : ["python3", "python"]) tries.push({ file: py, pre: ["-m", "yt_dlp"] });
    for (const t of tries) {
      const r = await run(t.file, [...t.pre, "--version"], 20_000);
      if (r.code === 0 && /^\d{4}\.\d/.test(r.out.trim())) return t;
    }
    return null;
  })();
  return found;
}

export type LocalResult = { ok: true; file: Buffer; title: string | null } | { ok: false; err: string; live?: boolean };

/**
 * Downloads `url` on this machine (max `maxMinutes`, 500 MB, ≤1080p mp4). Live streams are left to the sandbox
 * recorder (returns `live: true`). Cookies, when given, go to a temp file that is deleted afterwards.
 */
export async function downloadLocally(url: string, opts: { cookies?: string | null; maxMinutes: number; onStage?: (m: string) => Promise<void> }): Promise<LocalResult> {
  const cmd = await localYtdlp();
  if (!cmd) return { ok: false, err: "no local yt-dlp" };
  const dir = await mkdtemp(path.join(os.tmpdir(), "clip-dl-"));
  try {
    const base = [...cmd.pre, "--no-playlist", "--no-warnings", "--js-runtimes", "node"];
    if (opts.cookies) {
      await writeFile(path.join(dir, "cookies.txt"), opts.cookies, { mode: 0o600 });
      base.push("--cookies", path.join(dir, "cookies.txt"));
    }
    const info = await run(cmd.file, [...base, "-J", url], 120_000);
    if (info.code !== 0) return { ok: false, err: info.err || info.out };
    let meta: { title?: string; is_live?: boolean; duration?: number } = {};
    try {
      meta = JSON.parse(info.out);
    } catch {}
    if (meta.is_live) return { ok: false, err: "live", live: true };
    if (meta.duration && meta.duration > opts.maxMinutes * 60) return { ok: false, err: `The video is longer than ${opts.maxMinutes} minutes.` };
    await opts.onStage?.("Downloading the video on this computer…");
    const dl = await run(
      cmd.file,
      [
        ...base,
        "--max-filesize",
        "500M",
        "-f",
        "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/b",
        "--merge-output-format",
        "mp4",
        "-o",
        path.join(dir, "source.%(ext)s"),
        url,
      ],
      600_000,
    );
    const name = (await readdir(dir)).find((f) => f.startsWith("source.") && !/\.(part|ytdl|temp)$/i.test(f) && !/\.f\d+\./.test(f));
    if (!name) return { ok: false, err: dl.err || "No video was downloaded." };
    const file = path.join(dir, name);
    if ((await stat(file)).size < 1024) return { ok: false, err: dl.err || "The download was empty." };
    return { ok: true, file: await readFile(file), title: meta.title ?? null };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
