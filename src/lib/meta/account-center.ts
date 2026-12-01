import "server-only";
import { decrypt } from "@/lib/crypto";
import { graph, errorMessage, type Paged } from "./graph";
import { metaConfig, metaScopes } from "./config";

// ─── Permission & feature catalog ────────────────────────────────────────

export type PermissionInfo = { key: string; label: string; unlocks: string };

export const PERMISSIONS: PermissionInfo[] = [
  {
    key: "public_profile",
    label: "Public profile",
    unlocks: "Your name and picture",
  },
  {
    key: "pages_show_list",
    label: "List Pages",
    unlocks: "See the Pages you manage",
  },
  {
    key: "business_management",
    label: "Business management",
    unlocks: "Business portfolios and Pages owned through Business Manager",
  },
  {
    key: "pages_read_engagement",
    label: "Read Page engagement",
    unlocks: "Page posts, followers, reactions and comments counts",
  },
  {
    key: "pages_read_user_content",
    label: "Read Page user content",
    unlocks: "Visitor posts and comments on your Page",
  },
  {
    key: "pages_manage_posts",
    label: "Manage Page posts",
    unlocks: "Publish, schedule, edit and delete Page posts",
  },
  {
    key: "pages_manage_engagement",
    label: "Manage Page engagement",
    unlocks: "Reply to, hide and delete comments",
  },
  {
    key: "pages_manage_metadata",
    label: "Manage Page metadata",
    unlocks: "Page settings and webhooks subscriptions",
  },
  {
    key: "read_insights",
    label: "Read insights",
    unlocks: "Page and post reach, views and clicks",
  },
  {
    key: "instagram_basic",
    label: "Instagram basic",
    unlocks: "Instagram profile, media and tagged posts",
  },
  {
    key: "instagram_content_publish",
    label: "Instagram publishing",
    unlocks: "Publish photos, carousels and Reels",
  },
  {
    key: "instagram_manage_comments",
    label: "Instagram comments",
    unlocks: "Reply to, hide and delete comments; turn comments on/off",
  },
  {
    key: "instagram_manage_insights",
    label: "Instagram insights",
    unlocks: "Reach, views, saves, demographics",
  },
  {
    key: "pages_messaging",
    label: "Messenger",
    unlocks: "Read and answer Page messages (Inbox)",
  },
  {
    key: "instagram_manage_messages",
    label: "Instagram messages",
    unlocks: "Read and answer Instagram DMs (Inbox)",
  },
  {
    key: "whatsapp_business_management",
    label: "WhatsApp management",
    unlocks: "WhatsApp numbers, templates and profile",
  },
  {
    key: "whatsapp_business_messaging",
    label: "WhatsApp messaging",
    unlocks: "Send WhatsApp template messages",
  },
];

export type FeatureRow = {
  name: string;
  description: string;
  implemented: boolean;
  permissions: string[];
  /** Extra Meta requirements beyond permissions. */
  note?: string;
  href?: string;
  /** Optional product that needs an explicit Unlock. */
  unlock?: "inbox" | "whatsapp" | "threads";
};

export const FEATURES: FeatureRow[] = [
  // Publishing
  {
    name: "Connect Pages & Instagram",
    description: "Import every Page and linked Instagram professional account",
    implemented: true,
    permissions: ["pages_show_list", "business_management", "instagram_basic"],
    href: "/dashboard/social",
  },
  {
    name: "Publish & schedule posts",
    description: "Text, links, photos, videos; publish now or later",
    implemented: true,
    permissions: ["pages_manage_posts", "instagram_content_publish"],
    href: "/dashboard/social/compose",
  },
  {
    name: "Carousels / multi-photo posts",
    description: "2–10 photos in one post",
    implemented: true,
    permissions: ["pages_manage_posts", "instagram_content_publish"],
    href: "/dashboard/social/compose",
  },
  {
    name: "Reels (Facebook & Instagram)",
    description: "Vertical video with cover frame, audio name and feed sharing",
    implemented: true,
    permissions: ["pages_manage_posts", "instagram_content_publish"],
    href: "/dashboard/social/compose",
  },
  {
    name: "Stories (Facebook & Instagram)",
    description: "Photo or video Stories",
    implemented: true,
    permissions: ["pages_manage_posts", "instagram_content_publish"],
    href: "/dashboard/social/compose",
  },
  {
    name: "Alt text, first comment, collaborators",
    description: "Accessibility text, auto first comment, Instagram co-authors",
    implemented: true,
    permissions: ["pages_manage_engagement", "instagram_manage_comments", "instagram_content_publish"],
  },
  {
    name: "Text formatting & hashtag sets",
    description: "Bold/italic text, emoji, saved hashtag groups, per-platform captions",
    implemented: true,
    permissions: [],
    href: "/dashboard/social/compose",
  },
  {
    name: "Content calendar",
    description: "Month / week / day views, click to schedule, drag to reschedule",
    implemented: true,
    permissions: [],
    href: "/dashboard/social/calendar",
  },
  // Engagement
  {
    name: "Edit & delete Facebook posts",
    description: "Change the text of, or delete, published Page posts",
    implemented: true,
    permissions: ["pages_manage_posts"],
  },
  {
    name: "Comment moderation",
    description: "Reply, hide/unhide, delete comments",
    implemented: true,
    permissions: ["pages_manage_engagement", "pages_read_user_content", "instagram_manage_comments"],
  },
  {
    name: "Turn Instagram comments on/off",
    description: "Per post",
    implemented: true,
    permissions: ["instagram_manage_comments"],
  },
  {
    name: "Tagged Instagram posts",
    description: "Posts by others that tag your account",
    implemented: true,
    permissions: ["instagram_basic", "instagram_manage_comments"],
  },
  {
    name: "Messenger & Instagram inbox",
    description: "Read and answer direct messages",
    implemented: true,
    permissions: ["pages_messaging", "instagram_manage_messages"],
    unlock: "inbox",
    href: "/dashboard/social/inbox",
  },
  // Reporting
  {
    name: "Account & post reports",
    description: "Reach, views, interactions, engagement rate, reactions breakdown",
    implemented: true,
    permissions: ["read_insights", "pages_read_engagement", "instagram_manage_insights"],
    href: "/dashboard/social/reports",
  },
  {
    name: "Audience demographics",
    description: "Instagram/Threads followers by age, gender, city, country",
    implemented: true,
    permissions: ["instagram_manage_insights"],
    note: "100+ followers. Facebook Page demographics were removed from the API by Meta.",
  },
  {
    name: "Best time to post",
    description: "Engagement heatmap from your own posts",
    implemented: true,
    permissions: ["pages_read_engagement", "instagram_basic"],
  },
  {
    name: "Deleted-post detection",
    description: "Flags posts deleted in the Facebook/Instagram/Threads apps",
    implemented: true,
    permissions: ["pages_read_engagement", "instagram_basic"],
  },
  // Other Meta products
  {
    name: "Threads",
    description: "Connect Threads, publish text/photo posts, replies, insights",
    implemented: true,
    permissions: [],
    unlock: "threads",
    note: "Separate Threads login (Threads use case in the Meta app)",
  },
  {
    name: "Instagram without a Facebook Page",
    description: "Instagram Login for professional accounts not linked to a Page",
    implemented: true,
    permissions: [],
    href: "/dashboard/social/connections",
    note: "Needs INSTAGRAM_APP_ID / INSTAGRAM_APP_SECRET and a public https address",
  },
  {
    name: "YouTube",
    description: "Upload & schedule videos/Shorts, comments, channel & video analytics",
    implemented: true,
    permissions: [],
    href: "/dashboard/social/connections",
    note: "Google sign-in (separate from Meta)",
  },
  {
    name: "Unified inbox",
    description: "Messenger, Instagram DMs and comments from Facebook, Instagram, YouTube and Threads in one place",
    implemented: true,
    permissions: ["pages_messaging", "instagram_manage_messages"],
    unlock: "inbox",
    href: "/dashboard/social/inbox",
  },
  {
    name: "Brands & account groups",
    description: "Separate clients/brands; filter every module by brand; one-click account groups",
    implemented: true,
    permissions: [],
    href: "/dashboard/social/brands",
  },
  {
    name: "WhatsApp Business",
    description: "Numbers, quality rating, templates, business profile, send templates",
    implemented: true,
    permissions: ["whatsapp_business_management", "whatsapp_business_messaging"],
    unlock: "whatsapp",
    href: "/dashboard/social/whatsapp",
  },
  // Not built yet
  {
    name: "Real-time notifications",
    description: "Instant alerts for new comments, messages and mentions",
    implemented: false,
    permissions: ["pages_manage_metadata", "instagram_manage_comments"],
    note: "Needs a public HTTPS webhook URL (not localhost)",
  },
  {
    name: "Hashtag search",
    description: "Find public Instagram posts by hashtag",
    implemented: false,
    permissions: ["instagram_basic"],
    note: "Needs the 'Instagram Public Content Access' feature approved in App Review",
  },
  {
    name: "Ads & boosted post reporting",
    description: "Spend and results for ads",
    implemented: false,
    permissions: ["ads_read"],
    note: "Needs the Marketing API and App Review",
  },
  {
    name: "Lead Ads",
    description: "Download leads from lead forms",
    implemented: false,
    permissions: ["leads_retrieval", "pages_manage_ads"],
    note: "Needs App Review",
  },
  {
    name: "Shops & product tagging",
    description: "Tag catalog products in posts",
    implemented: false,
    permissions: ["catalog_management", "instagram_shopping_tag_products"],
    note: "Needs a Commerce account and App Review",
  },
];

// ─── Live details for one Facebook login ─────────────────────────────────

export type ConnectionDetails = {
  profile: { id: string; name: string; pictureUrl: string | null } | null;
  token: {
    valid: boolean;
    expiresAt: Date | null; // null = never
    dataAccessExpiresAt: Date | null;
    /** Whole days until Meta requires the user to log in again. */
    dataAccessDaysLeft: number | null;
    issuedAt: Date | null;
    error?: string;
  };
  permissions: {
    key: string;
    status: "granted" | "declined" | "expired" | "not_requested" | "missing";
  }[];
  granularTargets: Record<string, string[]>;
  pages: {
    id: string;
    name: string;
    category: string | null;
    tasks: string[];
    instagram: string | null;
  }[];
  businesses: { id: string; name: string; verification: string | null }[];
  errors: string[];
};

type DebugToken = {
  data: {
    is_valid: boolean;
    expires_at?: number;
    data_access_expires_at?: number;
    issued_at?: number;
    error?: { message: string };
    granular_scopes?: { scope: string; target_ids?: string[] }[];
  };
};

const ts = (n?: number) => (n ? new Date(n * 1000) : null);

export async function getConnectionDetails(userTokenEnc: string): Promise<ConnectionDetails> {
  const token = decrypt(userTokenEnc);
  const { appId, appSecret } = metaConfig();
  const errors: string[] = [];
  const settle = <T>(p: Promise<T>, label: string) =>
    p.catch((e) => {
      errors.push(`${label}: ${errorMessage(e)}`);
      return null;
    });

  const [me, perms, dbg, pages, businesses] = await Promise.all([
    settle(
      graph.get<{
        id: string;
        name: string;
        picture?: { data?: { url?: string } };
      }>("me", token, { fields: "id,name,picture.width(160){url}" }),
      "Profile",
    ),
    settle(graph.get<Paged<{ permission: string; status: string }>>("me/permissions", token), "Permissions"),
    // debug_token is called with the app token, not the user's token.
    settle(
      graph.get<DebugToken>("debug_token", null, {
        input_token: token,
        access_token: `${appId}|${appSecret}`,
      }),
      "Token check",
    ),
    settle(
      graph.get<
        Paged<{
          id: string;
          name: string;
          category?: string;
          tasks?: string[];
          instagram_business_account?: { username?: string };
        }>
      >("me/accounts", token, {
        fields: "id,name,category,tasks,instagram_business_account{username}",
        limit: 100,
      }),
      "Pages",
    ),
    settle(
      graph.get<Paged<{ id: string; name: string; verification_status?: string }>>("me/businesses", token, {
        fields: "id,name,verification_status",
        limit: 50,
      }),
      "Businesses",
    ),
  ]);

  const statusOf = new Map((perms?.data ?? []).map((p) => [p.permission, p.status]));
  const requested = new Set(metaScopes());
  const keys = [...new Set([...PERMISSIONS.map((p) => p.key), ...statusOf.keys()])];
  const permissions = keys.map((key) => {
    const s = statusOf.get(key);
    const status: ConnectionDetails["permissions"][number]["status"] =
      s === "granted" ? "granted" : s === "declined" ? "declined" : s === "expired" ? "expired" : requested.has(key) ? "missing" : "not_requested";
    return { key, status };
  });

  const granularTargets: Record<string, string[]> = {};
  for (const g of dbg?.data.granular_scopes ?? []) if (g.target_ids?.length) granularTargets[g.scope] = g.target_ids;

  return {
    profile: me ? { id: me.id, name: me.name, pictureUrl: me.picture?.data?.url ?? null } : null,
    token: {
      valid: dbg?.data.is_valid ?? !!me,
      expiresAt: dbg?.data.expires_at ? ts(dbg.data.expires_at) : null,
      dataAccessExpiresAt: ts(dbg?.data.data_access_expires_at),
      dataAccessDaysLeft: dbg?.data.data_access_expires_at ? Math.floor((dbg.data.data_access_expires_at * 1000 - Date.now()) / 86400_000) : null,
      issuedAt: ts(dbg?.data.issued_at),
      error: dbg?.data.error?.message,
    },
    permissions,
    granularTargets,
    pages: (pages?.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category ?? null,
      tasks: p.tasks ?? [],
      instagram: p.instagram_business_account?.username ?? null,
    })),
    businesses: (businesses?.data ?? []).map((b) => ({
      id: b.id,
      name: b.name,
      verification: b.verification_status ?? null,
    })),
    errors,
  };
}
