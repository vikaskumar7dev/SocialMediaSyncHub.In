import "server-only";
import { createHmac } from "node:crypto";
import { metaConfig } from "./config";
import { READ_CACHE_MS, apiFetch, cacheKey, clearMemo, memo, type CallKind } from "@/lib/http";

export class MetaApiError extends Error {
  constructor(
    message: string,
    public code?: number,
    public subcode?: number,
    public status?: number,
    public fbtraceId?: string,
  ) {
    super(message);
    this.name = "MetaApiError";
  }

  /** Token expired, revoked, or password changed. The user has to reconnect. */
  get isAuthError() {
    return this.code === 190 || this.code === 102 || (this.code === 10 && this.subcode === 458);
  }

  get isPermissionError() {
    return this.code === 10 || this.code === 200 || (this.code !== undefined && this.code >= 200 && this.code < 300);
  }
}

type Params = Record<string, string | number | boolean | undefined | null>;

function appSecretProof(token: string) {
  return createHmac("sha256", metaConfig().appSecret).update(token).digest("hex");
}

/** Instagram API with Instagram Login issues tokens starting with "IG"; they only work on graph.instagram.com. */
export const isInstagramLoginToken = (token: string | null) => !!token && token.startsWith("IG");

function base(token: string | null = null) {
  return isInstagramLoginToken(token) ? `https://graph.instagram.com/${metaConfig().version}` : `https://graph.facebook.com/${metaConfig().version}`;
}

function toSearch(params: Params) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  return sp;
}

async function handle<T>(res: Response): Promise<T> {
  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new MetaApiError(`Unexpected response from Meta (${res.status})`, undefined, undefined, res.status);
  }
  const b = body as {
    error?: { message: string; code?: number; error_subcode?: number; error_user_msg?: string; fbtrace_id?: string };
    /** rupload.facebook.com (video uploads) reports failures here instead of `error`. */
    debug_info?: { message?: string; type?: string; retriable?: boolean };
    success?: boolean;
    message?: string;
  };
  const err = b.error;
  if (!res.ok || err || b.success === false) {
    const msg =
      err?.error_user_msg ||
      err?.message ||
      (b.debug_info?.message && `Video upload failed: ${b.debug_info.message}${b.debug_info.type ? ` (${b.debug_info.type})` : ""}`) ||
      (b.success === false && b.message) ||
      // Unknown shape: keep a short piece of the raw answer so the real reason isn't lost.
      `Meta API error (${res.status})${text ? `: ${text.slice(0, 200)}` : ""}`;
    // Normal Graph errors are handled by callers (e.g. "metric unavailable"); only log replies we can't read,
    // as a warning so it doesn't trip the dev error overlay.
    if (!err) console.warn(`[meta] ${res.status} ${res.url.split("?")[0]} → ${text.slice(0, 500)}`);
    throw new MetaApiError(msg, err?.code, err?.error_subcode, res.status, err?.fbtrace_id);
  }
  return body as T;
}

type Method = "GET" | "POST" | "DELETE";

const metaFetch = (url: string, init: RequestInit, kind: CallKind) => apiFetch("Meta", url, init, kind, (m) => new MetaApiError(m));

async function request<T>(method: Method, path: string, token: string | null, params: Params = {}): Promise<T> {
  // appsecret_proof is a Facebook-app concept; Instagram Login tokens are sent without it.
  const auth: Params = token
    ? {
        access_token: token,
        ...(isInstagramLoginToken(token) ? {} : { appsecret_proof: appSecretProof(token) }),
      }
    : {};
  const url = path.startsWith("http") ? path : `${base(token)}/${path.replace(/^\//, "")}`;

  let res: Response;
  if (method === "GET" || method === "DELETE") {
    const sp = toSearch({ ...params, ...auth });
    res = await metaFetch(`${url}${url.includes("?") ? "&" : "?"}${sp}`, { method }, method === "GET" ? "read" : "write");
  } else {
    res = await metaFetch(
      url,
      {
        method,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: toSearch({ ...params, ...auth }),
      },
      "write",
    );
  }
  if (method !== "GET") clearMemo();
  return handle<T>(res);
}

/** multipart/form-data POST with a binary file (photos, videos). */
async function upload<T>(
  path: string,
  token: string,
  params: Params,
  file: { blob: Blob; filename: string; field?: string },
  host: "graph" | "graph-video" = "graph",
): Promise<T> {
  const form = new FormData();
  for (const [k, v] of toSearch({
    ...params,
    access_token: token,
    appsecret_proof: appSecretProof(token),
  }))
    form.set(k, v);
  form.set(file.field ?? "source", file.blob, file.filename);
  const url = `https://${host}.facebook.com/${metaConfig().version}/${path.replace(/^\//, "")}`;
  clearMemo();
  return handle<T>(await metaFetch(url, { method: "POST", body: form }, "upload"));
}

/** Instagram resumable upload (Reels): send the video bytes to rupload.facebook.com. */
async function ruploadVideo(containerId: string, token: string, blob: Blob, uri?: string) {
  const url = uri || `https://rupload.facebook.com/ig-api-upload/${metaConfig().version}/${containerId}`;
  const send = async () =>
    handle<{ success?: boolean; message?: string }>(
      await metaFetch(url, { method: "POST", headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(blob.size) }, body: blob }, "upload"),
    );
  try {
    return await send();
  } catch (e) {
    // Instagram's upload service fails now and then for no lasting reason; resending to the same
    // container is safe (nothing is published until media_publish), so try once more.
    if (e instanceof MetaApiError && e.isAuthError) throw e;
    await new Promise((r) => setTimeout(r, 3000));
    return send();
  }
}

export const graph = {
  get: <T>(path: string, token: string | null, params?: Params) => request<T>("GET", path, token, params),
  /** Same as get, but identical reads within 30s share one answer (reports, insights, audience). */
  getCached: <T>(path: string, token: string | null, params?: Params) =>
    memo(cacheKey("meta", path, token, JSON.stringify(params ?? {})), READ_CACHE_MS, () => request<T>("GET", path, token, params)),
  post: <T>(path: string, token: string | null, params?: Params) => request<T>("POST", path, token, params),
  del: <T>(path: string, token: string | null, params?: Params) => request<T>("DELETE", path, token, params),
  upload,
  ruploadVideo,
};

/** True when Meta says the object is gone (deleted, or no longer visible to this token). */
export function isNotFound(e: unknown) {
  return e instanceof MetaApiError && ((e.code === 100 && (e.subcode === 33 || /does not exist|Unsupported get request/i.test(e.message))) || e.code === 803);
}

/**
 * Meta answers a deleted Page post with the generic "#10 Object does not exist, cannot be loaded due to
 * missing permission..." error, which is identical to a permission problem. Callers must confirm the
 * token can still read the account before treating this as "deleted".
 */
export function isPossiblyMissing(e: unknown) {
  return e instanceof MetaApiError && (e.code === 10 || e.code === 100) && /does not exist/i.test(e.message);
}

export type Paged<T> = {
  data: T[];
  paging?: { cursors?: { before?: string; after?: string }; next?: string };
};

export function errorMessage(e: unknown) {
  if (e instanceof MetaApiError) return e.message;
  // Database errors quote the whole query (including encrypted tokens and emails): log them, show a short message.
  if (e instanceof Error && e.name.startsWith("PrismaClient")) {
    console.error("[db]", e);
    return "Couldn't save to the database. Please try again; if it keeps happening, check the server log.";
  }
  if (e instanceof Error) return e.message;
  return "Unknown error";
}
