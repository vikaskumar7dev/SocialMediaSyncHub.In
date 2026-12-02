import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { MetaApiError } from "@/lib/meta/graph";
import { appUrl } from "@/lib/meta/config";
import { READ_CACHE_MS, apiFetch, cacheKey, clearMemo, memo, type CallKind } from "@/lib/http";

/**
 * LinkedIn: OAuth 2.0 (3-legged), versioned REST API (https://api.linkedin.com/rest/*).
 *
 * Products (Developer Portal → your app → Products):
 *  - "Sign In with LinkedIn using OpenID Connect"  → openid profile email   (who the member is)
 *  - "Share on LinkedIn"                            → w_member_social        (post to the member's profile)
 *  - "Community Management API"                     → company Page posting, comments, Page analytics:
 *        w_organization_social r_organization_social rw_organization_admin
 *        r_organization_social_feed w_organization_social_feed (comments/reactions)
 *    LinkedIn only grants this on an app that has no other products; set LINKEDIN_SCOPES to match what the app has.
 *
 * Errors are raised as MetaApiError so the shared handling (Expired accounts, messages in the UI) works unchanged.
 */

export const LI_DEFAULT_SCOPES = "openid profile email w_member_social";
export const LI_ORG_SCOPES = "r_organization_social w_organization_social rw_organization_admin r_organization_social_feed w_organization_social_feed";
/** Linkedin-Version header (YYYYMM). Versions live at least a year; bump when LinkedIn sunsets this one. */
const LI_VERSION = process.env.LINKEDIN_API_VERSION || "202611";

export function linkedinConfig() {
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  const clientSecret = process.env.LINKEDIN_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
export const linkedinScopes = () => (process.env.LINKEDIN_SCOPES || LI_DEFAULT_SCOPES).split(/[\s,]+/).filter(Boolean);
export const linkedinRedirectUri = () => `${appUrl()}/api/linkedin/callback`;

export function linkedinAuthorizeUrl(state: string) {
  const cfg = linkedinConfig();
  if (!cfg) throw new Error("LinkedIn isn't configured. Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET.");
  const u = new URL("https://www.linkedin.com/oauth/v2/authorization");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", cfg.clientId);
  u.searchParams.set("redirect_uri", linkedinRedirectUri());
  u.searchParams.set("state", state);
  u.searchParams.set("scope", linkedinScopes().join(" "));
  return u.toString();
}

// ─── HTTP ────────────────────────────────────────────────────────────────

const liFetch = (url: string, init: RequestInit = {}, kind: CallKind = "read") => apiFetch("LinkedIn", url, init, kind, (m) => new MetaApiError(m));

type LiError = { message?: string; status?: number; serviceErrorCode?: number; code?: string; error?: string; error_description?: string };

/** Maps LinkedIn errors onto the codes the rest of the app understands (190 auth, 200 permission, 100/33 not found). */
function toError(status: number, body: LiError, raw: string) {
  const msg = body.error_description || body.message || (raw && !raw.startsWith("<") ? raw.slice(0, 200) : "") || `LinkedIn API error (${status})`;
  const auth = status === 401 || body.code === "REVOKED_ACCESS_TOKEN" || body.code === "EXPIRED_ACCESS_TOKEN" || body.error === "invalid_grant";
  const permissionHint =
    status === 403 && /permission|scope|access/i.test(msg) ? " Make sure the LinkedIn app has the needed product (and you re-connected after adding it)." : "";
  return new MetaApiError(
    `${msg}${permissionHint}`,
    auth ? 190 : status === 403 ? 200 : status === 404 ? 100 : status === 429 ? 4 : undefined,
    status === 404 ? 33 : undefined,
    status,
  );
}

async function handle<T>(res: Response): Promise<{ body: T; headers: Headers }> {
  const raw = res.status === 204 ? "" : await res.text();
  let body: unknown = {};
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    if (!res.ok) throw toError(res.status, {}, raw);
  }
  if (!res.ok) throw toError(res.status, body as LiError, raw);
  return { body: body as T, headers: res.headers };
}

const restHeaders = (token: string, extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${token}`,
  "Linkedin-Version": LI_VERSION,
  "X-Restli-Protocol-Version": "2.0.0",
  ...extra,
});

/** URN-safe path segment. */
export const enc = (urn: string) => encodeURIComponent(urn);
const REST = "https://api.linkedin.com/rest";

export const li = {
  get: async <T>(path: string, token: string, extra: Record<string, string> = {}) =>
    (await handle<T>(await liFetch(`${REST}/${path}`, { headers: restHeaders(token, extra) }))).body,
  getCached: <T>(path: string, token: string, extra: Record<string, string> = {}) =>
    memo(cacheKey("li", path, token, JSON.stringify(extra)), READ_CACHE_MS, () => li.get<T>(path, token, extra)),
  post: async <T>(path: string, token: string, body: unknown, extra: Record<string, string> = {}) => {
    clearMemo();
    return handle<T>(
      await liFetch(
        `${REST}/${path}`,
        { method: "POST", headers: restHeaders(token, { "Content-Type": "application/json", ...extra }), body: JSON.stringify(body) },
        "write",
      ),
    );
  },
  del: async (path: string, token: string) => {
    clearMemo();
    await handle(await liFetch(`${REST}/${path}`, { method: "DELETE", headers: restHeaders(token) }, "write"));
  },
};

// ─── OAuth ───────────────────────────────────────────────────────────────

export type LiTokens = { access_token: string; expires_in: number; refresh_token?: string; refresh_token_expires_in?: number; scope?: string };

async function tokenRequest(params: Record<string, string>) {
  const cfg = linkedinConfig();
  if (!cfg) throw new Error("LinkedIn isn't configured.");
  const { body } = await handle<LiTokens>(
    await liFetch(
      "https://www.linkedin.com/oauth/v2/accessToken",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
      },
      "write",
    ),
  );
  return body;
}

export const exchangeLinkedInCode = (code: string) => tokenRequest({ grant_type: "authorization_code", code, redirect_uri: linkedinRedirectUri() });

/**
 * A usable access token for a LinkedIn connection. Tokens last 60 days; refresh tokens are only issued to
 * approved Marketing partners, so without one the member reconnects when it expires (the account shows "Expired").
 */
export async function linkedinAccessToken(connectionId: string) {
  const c = await prisma.metaConnection.findUniqueOrThrow({ where: { id: connectionId } });
  const valid = !c.tokenExpiresAt || c.tokenExpiresAt.getTime() > Date.now() + 5 * 60_000;
  if (valid || !c.refreshTokenEnc) return decrypt(c.userTokenEnc);
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: decrypt(c.refreshTokenEnc) });
  const tokenEnc = encrypt(t.access_token);
  await prisma.metaConnection.update({
    where: { id: c.id },
    data: {
      userTokenEnc: tokenEnc,
      tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      ...(t.refresh_token ? { refreshTokenEnc: encrypt(t.refresh_token) } : {}),
    },
  });
  await prisma.socialAccount.updateMany({ where: { connectionId: c.id }, data: { accessTokenEnc: tokenEnc } });
  return t.access_token;
}

// ─── Identity, Pages, followers ──────────────────────────────────────────

type UserInfo = { sub: string; name?: string; given_name?: string; family_name?: string; picture?: string; email?: string };
type Acl = { role: string; state: string; roleAssignee?: string; organization?: string; organizationTarget?: string };
type Org = { id: number; localizedName?: string; vanityName?: string; name?: { localized?: Record<string, string> } };

/** Roles that can post as the Page (w_organization_social). */
const POSTING_ROLES = new Set(["ADMINISTRATOR", "CONTENT_ADMINISTRATOR", "DIRECT_SPONSORED_CONTENT_POSTER"]);

export async function linkedinUserInfo(token: string) {
  const { body } = await handle<UserInfo>(await liFetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${token}` } }));
  return body;
}

export async function administeredOrganizations(token: string) {
  const res = await li.get<{ elements?: Acl[] }>("organizationAcls?q=roleAssignee&state=APPROVED&count=100", token);
  const acls = (res.elements ?? []).filter((a) => POSTING_ROLES.has(a.role));
  const person = res.elements?.find((a) => a.roleAssignee)?.roleAssignee ?? null;
  const ids = [...new Set(acls.map((a) => (a.organization ?? a.organizationTarget ?? "").split(":").pop()).filter((x): x is string => !!x && /^\d+$/.test(x)))];
  if (!ids.length) return { person, orgs: [] as { urn: string; name: string; vanityName: string | null; role: string }[] };
  const lookup: { results?: Record<string, Org> } = await li
    .get<{ results?: Record<string, Org> }>(`organizations?ids=List(${ids.join(",")})`, token)
    .catch(() => ({ results: {} }));
  const orgs = ids.map((id) => {
    const o = lookup.results?.[id];
    const role = acls.find((a) => (a.organization ?? a.organizationTarget ?? "").endsWith(`:${id}`))?.role ?? "ADMINISTRATOR";
    return {
      urn: `urn:li:organization:${id}`,
      name: o?.localizedName ?? Object.values(o?.name?.localized ?? {})[0] ?? `LinkedIn Page ${id}`,
      vanityName: o?.vanityName ?? null,
      role,
    };
  });
  return { person, orgs };
}

export async function organizationFollowers(token: string, orgUrn: string) {
  const r = await li.getCached<{ firstDegreeSize?: number }>(`networkSizes/${enc(orgUrn)}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, token);
  return r.firstDegreeSize ?? null;
}

const hasScope = (scopes: string[], s: string) => scopes.includes(s);

/** Store the LinkedIn login and import the member profile + administered company Pages. */
export async function upsertLinkedInConnection(userId: string, t: LiTokens) {
  const scopes = (t.scope ?? linkedinScopes().join(",")).split(/[\s,]+/).filter(Boolean);
  const canOrg = hasScope(scopes, "w_organization_social") || hasScope(scopes, "rw_organization_admin");
  const me = hasScope(scopes, "openid") || hasScope(scopes, "profile") ? await linkedinUserInfo(t.access_token) : null;
  const admin = canOrg ? await administeredOrganizations(t.access_token) : { person: null, orgs: [] };
  const personId = me?.sub ?? admin.person?.split(":").pop() ?? null;
  if (!personId)
    throw new Error("LinkedIn didn't say who you are. Add “Sign In with LinkedIn using OpenID Connect” to the app, or the Community Management API.");

  const name = me?.name || [me?.given_name, me?.family_name].filter(Boolean).join(" ") || "LinkedIn member";
  const tokenEnc = encrypt(t.access_token);
  const conn = await prisma.metaConnection.upsert({
    where: { userId_fbUserId: { userId, fbUserId: `linkedin:${personId}` } },
    create: {
      userId,
      kind: "LINKEDIN",
      fbUserId: `linkedin:${personId}`,
      fbUserName: me?.email ? `${name} (${me.email})` : name,
      userTokenEnc: tokenEnc,
      tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      refreshTokenEnc: t.refresh_token ? encrypt(t.refresh_token) : null,
      scopes: scopes.join(","),
    },
    update: {
      fbUserName: me?.email ? `${name} (${me.email})` : name,
      userTokenEnc: tokenEnc,
      tokenExpiresAt: new Date(Date.now() + t.expires_in * 1000),
      ...(t.refresh_token ? { refreshTokenEnc: encrypt(t.refresh_token) } : {}),
      scopes: scopes.join(","),
    },
  });

  const now = new Date();
  const seen: string[] = [];
  const save = async (
    externalId: string,
    data: { name: string; username: string | null; category: string; pictureUrl: string | null; followers: number | null },
  ) => {
    const row = {
      connectionId: conn.id,
      ...data,
      accessTokenEnc: tokenEnc,
      status: "ACTIVE" as const,
      lastError: null,
      lastSyncedAt: now,
    };
    const acc = await prisma.socialAccount.upsert({
      where: { userId_platform_externalId: { userId, platform: "LINKEDIN", externalId } },
      create: { userId, platform: "LINKEDIN", externalId, ...row },
      update: row,
    });
    seen.push(acc.id);
  };

  let profiles = 0;
  if (hasScope(scopes, "w_member_social")) {
    await save(`urn:li:person:${personId}`, { name, username: null, category: "Profile", pictureUrl: me?.picture ?? null, followers: null });
    profiles++;
  }
  for (const o of admin.orgs) {
    const followers = await organizationFollowers(t.access_token, o.urn).catch(() => null);
    await save(o.urn, { name: o.name, username: o.vanityName, category: "Company Page", pictureUrl: null, followers });
  }

  await prisma.socialAccount.updateMany({
    where: { userId, connectionId: conn.id, id: { notIn: seen }, status: "ACTIVE" },
    data: { status: "DISCONNECTED", lastError: "No longer accessible with this LinkedIn login" },
  });
  return { connection: conn, profiles, pages: admin.orgs.length, scopes };
}

// ─── Text (LinkedIn "little text" format) ────────────────────────────────

/**
 * Commentary uses LinkedIn's little-text format: reserved characters must be backslash-escaped or the post is
 * rejected/garbled. Hashtags become {hashtag|\#|tag} so they stay clickable.
 */
export function toLittleText(text: string) {
  const esc = (s: string) => s.replace(/[\\|{}@[\]()<>#*_~]/g, (ch) => `\\${ch}`);
  // Hashtags are found first (letters incl. combining marks for scripts like Hindi, digits, _), the rest is escaped.
  const re = /(^|\s)#([\p{L}\p{M}\p{N}_]+)/gu;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    const start = m.index + m[1].length;
    out += esc(text.slice(last, start)) + `{hashtag|\\#|${m[2]}}`;
    last = start + 1 + m[2].length;
  }
  return out + esc(text.slice(last));
}

/** Readable text from little-text commentary (for lists and previews). */
export function fromLittleText(text: string) {
  return text
    .replace(/\{hashtag\|\\?#\|([^}]+)\}/g, "#$1")
    .replace(/@\[([^\]]+)\]\([^)]*\)/g, "@$1")
    .replace(/\\([\\|{}@[\]()<>#*_~])/g, "$1");
}

export const postUrl = (urn: string) => `https://www.linkedin.com/feed/update/${urn}/`;

// ─── Media uploads ───────────────────────────────────────────────────────

async function putBinary(url: string, token: string, body: Blob, contentType = "application/octet-stream") {
  const res = await liFetch(url, { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType }, body }, "upload");
  if (!res.ok) {
    const raw = await res.text().catch(() => "");
    throw toError(res.status, {}, raw || `Upload failed (${res.status})`);
  }
  return res.headers.get("etag");
}

const waitMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls an image/video until LinkedIn has processed it. Member-only tokens can't read assets back; then we just continue. */
async function waitUntilAvailable(kind: "images" | "videos", urn: string, token: string, tries: number, everyMs: number) {
  for (let i = 0; i < tries; i++) {
    let status: string | undefined;
    try {
      status = (await li.get<{ status?: string; processingFailureReason?: string }>(`${kind}/${enc(urn)}`, token)).status;
    } catch (e) {
      if (e instanceof MetaApiError && (e.code === 200 || e.status === 403)) return; // no read permission: assume fine
      throw e;
    }
    if (status === "AVAILABLE") return;
    if (status === "PROCESSING_FAILED") throw new Error(`LinkedIn couldn't process the ${kind === "images" ? "image" : "video"}.`);
    await waitMs(everyMs);
  }
  throw new Error(`LinkedIn is still processing the ${kind === "images" ? "image" : "video"}. Try again in a few minutes.`);
}

export async function uploadImage(token: string, owner: string, blob: Blob, mime: string) {
  const { body } = await li.post<{ value: { uploadUrl: string; image: string } }>("images?action=initializeUpload", token, {
    initializeUploadRequest: { owner },
  });
  await putBinary(body.value.uploadUrl, token, blob, mime);
  await waitUntilAvailable("images", body.value.image, token, 15, 2000);
  return body.value.image;
}

export async function uploadVideo(token: string, owner: string, blob: Blob) {
  const { body } = await li.post<{
    value: { video: string; uploadToken?: string; uploadInstructions: { firstByte: number; lastByte: number; uploadUrl: string }[] };
  }>("videos?action=initializeUpload", token, {
    initializeUploadRequest: { owner, fileSizeBytes: blob.size, uploadCaptions: false, uploadThumbnail: false },
  });
  const etags: string[] = [];
  for (const part of body.value.uploadInstructions) {
    const etag = await putBinary(part.uploadUrl, token, blob.slice(part.firstByte, part.lastByte + 1));
    if (!etag) throw new Error("LinkedIn didn't confirm a video part upload.");
    etags.push(etag);
  }
  await li.post("videos?action=finalizeUpload", token, {
    finalizeUploadRequest: { video: body.value.video, uploadToken: body.value.uploadToken ?? "", uploadedPartIds: etags },
  });
  await waitUntilAvailable("videos", body.value.video, token, 60, 5000);
  return body.value.video;
}

// ─── Posts ───────────────────────────────────────────────────────────────

export type LiPostContent =
  | { media: { id: string; altText?: string; title?: string } }
  | { multiImage: { images: { id: string; altText?: string }[] } }
  | { article: { source: string; title: string; description?: string; thumbnail?: string } };

export async function createPost(token: string, author: string, commentary: string, content?: LiPostContent) {
  const { headers } = await li.post("posts", token, {
    author,
    commentary: toLittleText(commentary),
    visibility: "PUBLIC",
    distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
    ...(content ? { content } : {}),
    lifecycleState: "PUBLISHED",
    isReshareDisabledByAuthor: false,
  });
  const id = headers.get("x-restli-id") ?? headers.get("x-linkedin-id");
  if (!id) throw new Error("LinkedIn accepted the post but didn't return its id.");
  return decodeURIComponent(id);
}

export const deletePost = (token: string, urn: string) => li.del(`posts/${enc(urn)}`, token);

export type LiPost = {
  id: string;
  commentary?: string;
  createdAt?: number;
  publishedAt?: number;
  lifecycleState?: string;
  content?: { media?: { id?: string; title?: string }; multiImage?: { images?: unknown[] }; article?: { source?: string; title?: string } };
};

export async function getPost(token: string, urn: string) {
  return li.get<LiPost>(`posts/${enc(urn)}?viewContext=AUTHOR`, token);
}

/** Posts by a company Page (needs r_organization_social). Member profiles can't be read back (r_member_social is closed). */
export async function listPosts(token: string, author: string, count: number) {
  const r = await li.getCached<{ elements?: LiPost[] }>(`posts?q=author&author=${enc(author)}&count=${Math.min(count, 100)}&sortBy=LAST_MODIFIED`, token, {
    "X-RestLi-Method": "FINDER",
  });
  return r.elements ?? [];
}

type SocialMeta = { commentSummary?: { count?: number }; reactionSummaries?: Record<string, { count?: number }> };
export async function socialMetadata(token: string, urns: string[]) {
  if (!urns.length) return {} as Record<string, { likes: number; comments: number }>;
  const r = await li
    .getCached<{ results?: Record<string, SocialMeta> }>(`socialMetadata?ids=List(${urns.map(enc).join(",")})`, token)
    .catch(() => ({ results: {} as Record<string, SocialMeta> }));
  const out: Record<string, { likes: number; comments: number }> = {};
  for (const [k, v] of Object.entries(r.results ?? {})) {
    out[decodeURIComponent(k)] = {
      likes: Object.values(v.reactionSummaries ?? {}).reduce((a, s) => a + (s.count ?? 0), 0),
      comments: v.commentSummary?.count ?? 0,
    };
  }
  return out;
}

// ─── Comments ────────────────────────────────────────────────────────────

export type LiComment = {
  id: string;
  commentUrn?: string;
  actor?: string;
  message?: { text?: string };
  created?: { time?: number };
  likesSummary?: { totalLikes?: number; aggregatedTotalLikes?: number };
  commentsSummary?: { aggregatedTotalComments?: number };
};

export async function listComments(token: string, threadUrn: string) {
  const r = await li.get<{ elements?: LiComment[] }>(`socialActions/${enc(threadUrn)}/comments?count=50`, token);
  return r.elements ?? [];
}

/** The post (activity) a comment URN belongs to: urn:li:comment:(urn:li:activity:123,456) → urn:li:activity:123. */
export const commentThread = (commentUrn: string) => commentUrn.match(/^urn:li:comment:\((urn:li:[a-zA-Z]+:\d+),/)?.[1] ?? null;

export async function createComment(token: string, actor: string, objectUrn: string, text: string, parentCommentUrn?: string) {
  const thread = parentCommentUrn ?? objectUrn;
  const { body } = await li.post<{ commentUrn?: string; id?: string }>(`socialActions/${enc(thread)}/comments`, token, {
    actor,
    object: objectUrn,
    message: { text },
    ...(parentCommentUrn ? { parentComment: parentCommentUrn } : {}),
  });
  return { id: body.commentUrn ?? body.id ?? "" };
}

export async function deleteComment(token: string, commentUrn: string, actor: string) {
  const thread = commentThread(commentUrn);
  const id = commentUrn.match(/,(\d+)\)$/)?.[1];
  if (!thread || !id) throw new Error("Unknown LinkedIn comment.");
  const asOrg = actor.startsWith("urn:li:organization:") ? `?actor=${enc(actor)}` : "";
  await li.del(`socialActions/${enc(thread)}/comments/${id}${asOrg}`, token);
}

// ─── Page analytics ──────────────────────────────────────────────────────

export type ShareStats = {
  impressionCount?: number;
  uniqueImpressionsCount?: number;
  clickCount?: number;
  likeCount?: number;
  commentCount?: number;
  shareCount?: number;
  engagement?: number;
};

export async function orgShareStats(token: string, orgUrn: string, sinceMs?: number, untilMs?: number) {
  const range = sinceMs && untilMs ? `&timeIntervals=(timeRange:(start:${sinceMs},end:${untilMs}),timeGranularityType:DAY)` : "";
  const r = await li.getCached<{ elements?: { timeRange?: { start: number; end: number }; totalShareStatistics?: ShareStats }[] }>(
    `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(orgUrn)}${range}`,
    token,
  );
  return r.elements ?? [];
}

export async function postShareStats(token: string, orgUrn: string, postUrn: string) {
  const key = postUrn.startsWith("urn:li:ugcPost:") ? `ugcPosts=List(${enc(postUrn)})` : `shares=List(${enc(postUrn)})`;
  const r = await li.getCached<{ elements?: { totalShareStatistics?: ShareStats }[] }>(
    `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${enc(orgUrn)}&${key}`,
    token,
  );
  return r.elements?.[0]?.totalShareStatistics ?? null;
}

export async function orgFollowerGains(token: string, orgUrn: string, sinceMs: number, untilMs: number) {
  const r = await li.getCached<{ elements?: { timeRange?: { start: number }; followerGains?: { organicFollowerGain?: number; paidFollowerGain?: number } }[] }>(
    `organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${enc(orgUrn)}&timeIntervals=(timeRange:(start:${sinceMs},end:${untilMs}),timeGranularityType:DAY)`,
    token,
  );
  return r.elements ?? [];
}

export type FacetCount = { label: string; value: number };
/** Lifetime follower demographics by country, function, seniority and industry (top entries; values are URNs). */
export async function orgFollowerDemographics(token: string, orgUrn: string) {
  type Row = { followerCounts?: { organicFollowerCount?: number } } & Record<string, unknown>;
  const r = await li.getCached<{ elements?: Record<string, Row[] | string>[] }>(
    `organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${enc(orgUrn)}`,
    token,
  );
  const e = r.elements?.[0] ?? {};
  const facet = (name: string, key: string): FacetCount[] =>
    ((e[name] as Row[] | undefined) ?? [])
      .map((row) => ({ label: String(row[key] ?? ""), value: row.followerCounts?.organicFollowerCount ?? 0 }))
      .filter((x) => x.label)
      .sort((a, b) => b.value - a.value)
      .slice(0, 10);
  return {
    countries: facet("followerCountsByGeoCountry", "geo"),
    functions: facet("followerCountsByFunction", "function"),
    seniorities: facet("followerCountsBySeniority", "seniority"),
    industries: facet("followerCountsByIndustry", "industry"),
  };
}

export const isOrg = (externalId: string) => externalId.startsWith("urn:li:organization:");
