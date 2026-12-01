import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { metaConfig } from "./config";

/** Verifies and decodes a Meta `signed_request` (used by deauthorize / data deletion callbacks). */
export function parseSignedRequest(signedRequest: string): { user_id?: string; algorithm?: string } | null {
  const [sig, payload] = signedRequest.split(".");
  if (!sig || !payload) return null;

  const expected = createHmac("sha256", metaConfig().appSecret).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return data?.algorithm?.toUpperCase() === "HMAC-SHA256" ? data : null;
  } catch {
    return null;
  }
}
