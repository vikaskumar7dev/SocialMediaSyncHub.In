import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { MetaApiError, graph, type Paged } from "./graph";
import { googleAccessToken, isRevokedGoogleLogin } from "@/lib/google/youtube";
import { linkedinAccessToken } from "@/lib/linkedin/api";
import { metaConfig, oauthRedirectUri } from "./config";

// ─── OAuth token exchange ────────────────────────────────────────────────

export async function exchangeCodeForLongLivedToken(code: string) {
  const { appId, appSecret } = metaConfig();
  const short = await graph.get<{ access_token: string }>("oauth/access_token", null, {
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: oauthRedirectUri(),
    code,
  });
  const long = await graph.get<{ access_token: string; expires_in?: number }>("oauth/access_token", null, {
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: short.access_token,
  });
  return {
    token: long.access_token,
    expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null,
  };
}

// ─── Discover pages + Instagram accounts and store them ──────────────────

type FbPage = {
  id: string;
  name: string;
  access_token: string;
  category?: string;
  username?: string;
  followers_count?: number;
  fan_count?: number;
  picture?: { data?: { url?: string } };
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
    profile_picture_url?: string;
    followers_count?: number;
    media_count?: number;
  };
};

const PAGE_FIELDS =
  "id,name,access_token,category,username,followers_count,fan_count,picture{url}," +
  "instagram_business_account{id,username,name,profile_picture_url,followers_count,media_count}";

async function fetchAllPages(userToken: string) {
  const pages: FbPage[] = [];
  let res = await graph.get<Paged<FbPage>>("me/accounts", userToken, {
    fields: PAGE_FIELDS,
    limit: 100,
  });
  pages.push(...res.data);
  while (res.paging?.next && pages.length < 500) {
    res = await graph.get<Paged<FbPage>>(res.paging.next, null);
    pages.push(...res.data);
  }
  return pages;
}

/** Connect (or refresh) a Facebook login for a platform user and import its Pages + IG accounts. */
export async function upsertConnection(userId: string, userToken: string, expiresAt: Date | null) {
  const me = await graph.get<{ id: string; name: string }>("me", userToken, {
    fields: "id,name",
  });
  const perms = await graph.get<Paged<{ permission: string; status: string }>>("me/permissions", userToken);
  const granted = perms.data.filter((p) => p.status === "granted").map((p) => p.permission);

  const connection = await prisma.metaConnection.upsert({
    where: { userId_fbUserId: { userId, fbUserId: me.id } },
    create: {
      userId,
      fbUserId: me.id,
      fbUserName: me.name,
      userTokenEnc: encrypt(userToken),
      tokenExpiresAt: expiresAt,
      scopes: granted.join(","),
    },
    update: {
      fbUserName: me.name,
      userTokenEnc: encrypt(userToken),
      tokenExpiresAt: expiresAt,
      scopes: granted.join(","),
    },
  });

  const imported = await importAccounts(userId, connection.id, userToken);
  return { connection, granted, ...imported };
}

export async function importAccounts(userId: string, connectionId: string, userToken: string) {
  const pages = await fetchAllPages(userToken);
  const now = new Date();
  const seen: string[] = [];
  let facebook = 0;
  let instagram = 0;

  for (const page of pages) {
    const tokenEnc = encrypt(page.access_token);
    const fb = await prisma.socialAccount.upsert({
      where: {
        userId_platform_externalId: {
          userId,
          platform: "FACEBOOK",
          externalId: page.id,
        },
      },
      create: {
        userId,
        connectionId,
        platform: "FACEBOOK",
        externalId: page.id,
        name: page.name,
        username: page.username ?? null,
        category: page.category ?? null,
        pictureUrl: page.picture?.data?.url ?? null,
        followers: page.followers_count ?? page.fan_count ?? null,
        accessTokenEnc: tokenEnc,
        lastSyncedAt: now,
      },
      update: {
        connectionId,
        name: page.name,
        username: page.username ?? null,
        category: page.category ?? null,
        pictureUrl: page.picture?.data?.url ?? null,
        followers: page.followers_count ?? page.fan_count ?? null,
        accessTokenEnc: tokenEnc,
        status: "ACTIVE",
        lastError: null,
        lastSyncedAt: now,
      },
    });
    seen.push(fb.id);
    facebook++;

    const ig = page.instagram_business_account;
    if (ig) {
      const acc = await prisma.socialAccount.upsert({
        where: {
          userId_platform_externalId: {
            userId,
            platform: "INSTAGRAM",
            externalId: ig.id,
          },
        },
        create: {
          userId,
          connectionId,
          platform: "INSTAGRAM",
          externalId: ig.id,
          pageId: page.id,
          name: ig.name || ig.username || page.name,
          username: ig.username ?? null,
          pictureUrl: ig.profile_picture_url ?? null,
          followers: ig.followers_count ?? null,
          mediaCount: ig.media_count ?? null,
          accessTokenEnc: tokenEnc,
          lastSyncedAt: now,
        },
        update: {
          connectionId,
          pageId: page.id,
          name: ig.name || ig.username || page.name,
          username: ig.username ?? null,
          pictureUrl: ig.profile_picture_url ?? null,
          followers: ig.followers_count ?? null,
          mediaCount: ig.media_count ?? null,
          accessTokenEnc: tokenEnc,
          status: "ACTIVE",
          lastError: null,
          lastSyncedAt: now,
        },
      });
      seen.push(acc.id);
      instagram++;
    }
  }

  // Pages the user no longer manages through this login.
  await prisma.socialAccount.updateMany({
    where: { userId, connectionId, id: { notIn: seen }, status: "ACTIVE" },
    data: {
      status: "DISCONNECTED",
      lastError: "No longer accessible with this Facebook login",
    },
  });

  return { facebook, instagram };
}

// ─── Access helpers (always scoped to the owning user) ───────────────────

export async function getOwnedAccount(userId: string, accountId: string) {
  const account = await prisma.socialAccount.findFirst({
    where: { id: accountId, userId },
  });
  if (!account) return null;
  // YouTube access tokens last an hour; get a fresh one from the stored refresh token.
  if (account.platform === "YOUTUBE") {
    try {
      return {
        ...account,
        token: await googleAccessToken(account.connectionId),
      };
    } catch (e) {
      // Google won't refresh this login any more: flag the channel so the UI asks to reconnect it.
      if (isRevokedGoogleLogin(e) && account.status === "ACTIVE") {
        await prisma.socialAccount
          .update({ where: { id: account.id }, data: { status: "EXPIRED", lastError: "YouTube login expired or was revoked. Reconnect YouTube." } })
          .catch(() => undefined);
      }
      return { ...account, token: decrypt(account.accessTokenEnc) }; // the API call will report the auth error
    }
  }
  if (account.platform === "LINKEDIN") {
    try {
      return { ...account, token: await linkedinAccessToken(account.connectionId) };
    } catch {
      return { ...account, token: decrypt(account.accessTokenEnc) };
    }
  }
  return { ...account, token: decrypt(account.accessTokenEnc) };
}

export type OwnedAccount = NonNullable<Awaited<ReturnType<typeof getOwnedAccount>>>;

/** Record auth failures on the account so the UI can ask the user to reconnect. */
export async function recordAccountError(accountId: string, e: unknown) {
  if (e instanceof MetaApiError && e.isAuthError) {
    await prisma.socialAccount.update({
      where: { id: accountId },
      data: { status: "EXPIRED", lastError: e.message },
    });
  }
}
