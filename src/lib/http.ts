import "server-only";
import { createHash } from "node:crypto";

/**
 * Shared network behaviour for the Meta, Threads and Google clients:
 *  - every call has a time limit sized to what it does (quick reads vs. big video uploads),
 *  - reads are retried once on a network blip, 5xx or rate limit,
 *  - opt-in short cache for read-heavy screens (reports, insights, audience), with identical
 *    in-flight requests shared. Any write clears it so nothing stale shows after an action.
 */

export const TIMEOUTS = {
  /** Plain reads: profile, feed, comments, insights. */
  read: 20_000,
  /** Small writes: create post, reply, hide, delete. */
  write: 45_000,
  /** Binary uploads (photos, videos, YouTube). */
  upload: 15 * 60_000,
} as const;

export type CallKind = keyof typeof TIMEOUTS;

export class TimeoutError extends Error {
  constructor(provider: string, ms: number) {
    super(`${provider} didn't answer within ${Math.round(ms / 1000)} seconds. Please try again.`);
    this.name = "TimeoutError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const retriable = (status: number) => status === 429 || status >= 500;

/**
 * fetch() with a timeout. Reads (kind "read") get one retry for transient failures.
 * Writes are never retried, so a post can't be published twice.
 */
export async function apiFetch(
  provider: string,
  url: string,
  init: RequestInit = {},
  kind: CallKind = "read",
  toError: (message: string) => Error = (m) => new Error(m),
): Promise<Response> {
  const ms = TIMEOUTS[kind];
  const attempts = kind === "read" ? 2 : 1;
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(ms),
      });
      if (i < attempts && retriable(res.status)) {
        await sleep(400 * i);
        continue;
      }
      return res;
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      if (i < attempts && !timedOut) {
        await sleep(400 * i);
        continue;
      }
      if (timedOut) throw toError(new TimeoutError(provider, ms).message);
      throw toError(`Couldn't reach ${provider}. Check the internet connection and try again.`);
    }
  }
}

// ─── Short read cache ────────────────────────────────────────────────────

const MAX_ENTRIES = 500;
const store = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();

export const cacheKey = (...parts: (string | null | undefined)[]) =>
  createHash("sha256")
    .update(parts.map((p) => p ?? "").join("\u0000"))
    .digest("base64url");

/** Run fn once per key within ttl; concurrent callers share the same request. Failures aren't cached. */
export function memo<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && now - hit.at < hit.ttl) return hit.value as Promise<T>;
  const value = fn();
  store.set(key, { at: now, ttl: ttlMs, value });
  value.catch(() => store.delete(key));
  if (store.size > MAX_ENTRIES) {
    for (const [k, v] of store) if (now - v.at >= v.ttl || store.size > MAX_ENTRIES) store.delete(k);
  }
  return value;
}

/** Forget cached reads (called after every write). */
export function clearMemo() {
  store.clear();
}

/** How long cached reads live. Long enough to make tab switches instant, short enough to stay current. */
export const READ_CACHE_MS = 30_000;
