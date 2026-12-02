import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";
import { getOwnedAccount } from "@/lib/meta/accounts";
import { MetaApiError, errorMessage, graph } from "@/lib/meta/graph";
import { memo } from "@/lib/http";

/**
 * Instagram profile search for the composer's collaborator picker.
 *
 * Instagram's API has no "search people" endpoint. What we can do:
 *  - suggest the user's own Instagram accounts and collaborators they used before (matched on the typed text),
 *  - look up the exact username typed via Business Discovery, which returns name, picture and followers
 *    for professional (business/creator) accounts. Personal accounts can't be looked up, but can still be invited.
 *
 * GET /api/instagram/profiles?q=<text>
 */

type ProfileSuggestion = {
  username: string;
  name?: string;
  picture?: string | null;
  followers?: number;
  source: "yours" | "recent" | "lookup";
};

const USERNAME = /^[A-Za-z0-9._]{1,30}$/;
const LOOKUP_TTL_MS = 10 * 60_000;

type Discovery = {
  business_discovery?: { username: string; name?: string; profile_picture_url?: string; followers_count?: number };
};

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().replace(/^@/, "").toLowerCase().slice(0, 30);

  const [igAccounts, recentPosts] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { userId: user.id, platform: "INSTAGRAM", status: "ACTIVE" },
      select: { id: true, username: true, name: true, pictureUrl: true, followers: true, pageId: true },
    }),
    prisma.post.findMany({
      where: { userId: user.id, account: { platform: "INSTAGRAM" } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 200,
      select: { options: true },
    }),
  ]);

  const out = new Map<string, ProfileSuggestion>();
  const add = (s: ProfileSuggestion) => {
    const k = s.username.toLowerCase();
    if (!out.has(k)) out.set(k, s);
  };
  const matches = (u: string, name?: string | null) => !q || u.toLowerCase().includes(q) || !!name?.toLowerCase().includes(q);

  for (const a of igAccounts) {
    if (a.username && matches(a.username, a.name)) {
      add({ username: a.username, name: a.name, picture: a.pictureUrl, followers: a.followers ?? undefined, source: "yours" });
    }
  }
  for (const p of recentPosts) {
    const list = (p.options as { collaborators?: unknown } | null)?.collaborators;
    if (!Array.isArray(list)) continue;
    for (const u of list) if (typeof u === "string" && USERNAME.test(u) && matches(u)) add({ username: u, source: "recent" });
  }

  // Exact-username lookup through an Instagram account connected via Facebook (Business Discovery needs one).
  let lookup: ProfileSuggestion | null = null;
  let lookupNote: string | null = null;
  if (q.length >= 2 && USERNAME.test(q)) {
    const via = igAccounts.find((a) => a.pageId);
    if (!via) {
      lookupNote = "Connect an Instagram account through Facebook to preview profiles.";
    } else {
      try {
        lookup = await memo(`igprofile:${q}`, LOOKUP_TTL_MS, async () => {
          const acc = await getOwnedAccount(user.id, via.id);
          if (!acc) return null;
          try {
            const r = await graph.get<Discovery>(acc.externalId, acc.token, {
              fields: `business_discovery.username(${q}){username,name,profile_picture_url,followers_count}`,
            });
            const b = r.business_discovery;
            return b
              ? { username: b.username, name: b.name, picture: b.profile_picture_url ?? null, followers: b.followers_count, source: "lookup" as const }
              : null;
          } catch (e) {
            // Meta answers "not found" for personal accounts and usernames that don't exist; that's not an error for us.
            if (e instanceof MetaApiError && (e.code === 110 || e.code === 100 || e.subcode === 2207013)) return null;
            throw e;
          }
        });
        if (!lookup) lookupNote = `No public professional account named @${q}. Personal accounts can still be invited.`;
      } catch (e) {
        lookupNote = `Couldn't look up @${q}: ${errorMessage(e)}`;
      }
    }
  }

  if (lookup) {
    // The looked-up profile goes first, and enriches a matching "recent" entry.
    out.delete(lookup.username.toLowerCase());
    out.set(lookup.username.toLowerCase(), lookup);
  }
  const suggestions = [...out.values()].sort((a, b) => (a.source === "lookup" ? -1 : b.source === "lookup" ? 1 : 0)).slice(0, 8);

  return NextResponse.json({ suggestions, lookupNote }, { headers: { "Cache-Control": "private, max-age=30" } });
}
