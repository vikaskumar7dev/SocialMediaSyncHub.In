import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { appUrl } from "./meta/config";

// Signed, expiring public links to uploaded media. Instagram (Instagram Login) and Threads only accept
// media by public URL, so they fetch our files through these links (via PUBLIC_BASE_URL, e.g. a tunnel
// or the production domain). Nothing else about the app is exposed.

function secret() {
  const s = process.env.TOKEN_ENCRYPTION_KEY;
  if (!s) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  return s;
}

export function publicBaseUrl() {
  return (process.env.PUBLIC_BASE_URL?.trim() || appUrl()).replace(/\/$/, "");
}

/** True when Meta's servers can actually reach publicBaseUrl() (not localhost). */
export function hasPublicBase() {
  try {
    const h = new URL(publicBaseUrl()).hostname;
    return !["localhost", "127.0.0.1", "[::1]"].includes(h) && !h.endsWith(".localhost");
  } catch {
    return false;
  }
}

const sign = (id: string, exp: number) => createHmac("sha256", secret()).update(`media:${id}:${exp}`).digest("base64url");

export function signedMediaUrl(mediaId: string, ext: string, ttlSeconds = 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  // The extension in the path helps services that sniff the type from the URL.
  return `${publicBaseUrl()}/api/public/media/${mediaId}.${ext}?e=${exp}&s=${sign(mediaId, exp)}`;
}

export function verifyMediaSignature(mediaId: string, exp: string | null, sig: string | null) {
  const e = Number(exp);
  if (!sig || !Number.isFinite(e) || e < Date.now() / 1000) return false;
  const expected = Buffer.from(sign(mediaId, e));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
