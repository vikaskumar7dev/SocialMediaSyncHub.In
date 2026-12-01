import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { MetaApiError, graph } from "./graph";
import { apiFetch } from "@/lib/http";

const igFetch = (url: string, init: RequestInit = {}, kind: "read" | "write" = "read") => apiFetch("Instagram", url, init, kind, (m) => new MetaApiError(m));
import { publicBaseUrl } from "@/lib/public-media";

// Instagram API with Instagram Login: connect Instagram professional accounts that are NOT linked
// to a Facebook Page. Uses the Instagram app ID/secret from the Meta app's Instagram use case.

export const INSTAGRAM_LOGIN_SCOPES = [
  "instagram_business_basic",
  "instagram_business_content_publish",
  "instagram_business_manage_comments",
  "instagram_business_manage_messages",
  "instagram_business_manage_insights",
];

export function instagramLoginConfig() {
  const appId = process.env.INSTAGRAM_APP_ID;
  const appSecret = process.env.INSTAGRAM_APP_SECRET;
  return appId && appSecret ? { appId, appSecret } : null;
}

/** Instagram rejects http/localhost redirects, so the callback uses the public base (tunnel or domain). */
export const instagramRedirectUri = () => `${publicBaseUrl()}/api/instagram/callback`;

export function instagramAuthorizeUrl(state: string) {
  const cfg = instagramLoginConfig();
  if (!cfg) throw new Error("Instagram Login isn't configured. Set INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET.");
  const u = new URL("https://www.instagram.com/oauth/authorize");
  u.searchParams.set("client_id", cfg.appId);
  u.searchParams.set("redirect_uri", instagramRedirectUri());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", INSTAGRAM_LOGIN_SCOPES.join(","));
  u.searchParams.set("enable_fb_login", "0");
  u.searchParams.set("force_authentication", "1");
  u.searchParams.set("state", state);
  return u.toString();
}

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as {
    error_message?: string;
    error?: { message?: string; code?: number } | string;
    error_type?: string;
  };
  if (!res.ok || body.error || body.error_message) {
    const msg = body.error_message || (typeof body.error === "object" ? body.error?.message : body.error) || `Instagram error (${res.status})`;
    throw new MetaApiError(msg, typeof body.error === "object" ? body.error?.code : undefined, undefined, res.status);
  }
  return body as T;
}

export async function exchangeInstagramCode(code: string) {
  const cfg = instagramLoginConfig();
  if (!cfg) throw new Error("Instagram Login isn't configured.");
  const short = await json<{ access_token: string; user_id: number | string }>(
    await igFetch(
      "https://api.instagram.com/oauth/access_token",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.appId,
          client_secret: cfg.appSecret,
          grant_type: "authorization_code",
          redirect_uri: instagramRedirectUri(),
          code,
        }),
      },
      "write",
    ),
  );
  const long = await json<{ access_token: string; expires_in?: number }>(
    await igFetch(
      `https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: cfg.appSecret, access_token: short.access_token })}`,
    ),
  );
  return {
    token: long.access_token,
    expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
  };
}

type IgMe = {
  id: string;
  user_id?: string;
  username: string;
  name?: string;
  profile_picture_url?: string;
  followers_count?: number;
  media_count?: number;
  account_type?: string;
};

/** Store the Instagram login and its account (graph.ts routes "IG…" tokens to graph.instagram.com). */
export async function upsertInstagramConnection(userId: string, token: string, expiresAt: Date | null) {
  const me = await graph.get<IgMe>("me", token, {
    fields: "id,user_id,username,name,profile_picture_url,followers_count,media_count,account_type",
  });
  const igId = me.user_id ?? me.id;
  if (me.account_type && !["BUSINESS", "MEDIA_CREATOR", "CREATOR"].includes(me.account_type)) {
    throw new Error("Only Instagram Business or Creator accounts can be managed. Switch the account to a professional account in the Instagram app.");
  }
  const conn = await prisma.metaConnection.upsert({
    where: { userId_fbUserId: { userId, fbUserId: `instagram:${igId}` } },
    create: {
      userId,
      kind: "INSTAGRAM",
      fbUserId: `instagram:${igId}`,
      fbUserName: `@${me.username}`,
      userTokenEnc: encrypt(token),
      tokenExpiresAt: expiresAt,
      scopes: INSTAGRAM_LOGIN_SCOPES.join(","),
    },
    update: {
      fbUserName: `@${me.username}`,
      userTokenEnc: encrypt(token),
      tokenExpiresAt: expiresAt,
    },
  });
  const data = {
    connectionId: conn.id,
    name: me.name || me.username,
    username: me.username,
    pictureUrl: me.profile_picture_url ?? null,
    followers: me.followers_count ?? null,
    mediaCount: me.media_count ?? null,
    accessTokenEnc: encrypt(token),
    pageId: null,
    status: "ACTIVE" as const,
    lastError: null,
    lastSyncedAt: new Date(),
  };
  // If this Instagram account was already connected through a Facebook Page, keep that record
  // (it has more features) and just leave it; otherwise create/refresh the standalone one.
  const existing = await prisma.socialAccount.findUnique({
    where: {
      userId_platform_externalId: {
        userId,
        platform: "INSTAGRAM",
        externalId: igId,
      },
    },
  });
  if (existing && existing.pageId) return { connection: conn, username: me.username, alreadyLinked: true };
  await prisma.socialAccount.upsert({
    where: {
      userId_platform_externalId: {
        userId,
        platform: "INSTAGRAM",
        externalId: igId,
      },
    },
    create: { userId, platform: "INSTAGRAM", externalId: igId, ...data },
    update: data,
  });
  return { connection: conn, username: me.username, alreadyLinked: false };
}

/** Instagram Login tokens last 60 days; refresh the ones expiring within 10 days. */
export async function refreshInstagramTokens() {
  const soon = new Date(Date.now() + 10 * 86400_000);
  const conns = await prisma.metaConnection.findMany({
    where: { kind: "INSTAGRAM", tokenExpiresAt: { lt: soon } },
  });
  for (const c of conns) {
    try {
      const r = await json<{ access_token: string; expires_in?: number }>(
        await igFetch(
          `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: decrypt(c.userTokenEnc) })}`,
        ),
      );
      const enc = encrypt(r.access_token);
      await prisma.metaConnection.update({
        where: { id: c.id },
        data: {
          userTokenEnc: enc,
          tokenExpiresAt: r.expires_in ? new Date(Date.now() + r.expires_in * 1000) : null,
        },
      });
      await prisma.socialAccount.updateMany({
        where: { connectionId: c.id },
        data: { accessTokenEnc: enc },
      });
    } catch (e) {
      await prisma.socialAccount.updateMany({
        where: { connectionId: c.id },
        data: {
          status: "EXPIRED",
          lastError: `Instagram login expired: ${(e as Error).message}`,
        },
      });
    }
  }
}
