import "server-only";

export function metaConfig() {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret) throw new Error("META_APP_ID / META_APP_SECRET are not set");
  return {
    appId,
    appSecret,
    version: process.env.META_GRAPH_VERSION || "v27.0",
  };
}

export function appUrl() {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
}

export function oauthRedirectUri() {
  return `${appUrl()}/api/meta/callback`;
}

/**
 * Optional Meta products. Their permissions are only requested when the user clicks "Unlock",
 * so an app without that product enabled never breaks the normal login.
 */
export const UNLOCKABLE = {
  inbox: {
    title: "Messenger & Instagram inbox",
    scopes: ["pages_messaging", "instagram_manage_messages"],
    setup: "In the Meta App Dashboard add the Messenger product (and Instagram messaging under the Instagram use case).",
  },
  whatsapp: {
    title: "WhatsApp Business",
    scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
    setup: "In the Meta App Dashboard add the WhatsApp product and link a WhatsApp Business Account.",
  },
} as const;
export type Unlockable = keyof typeof UNLOCKABLE;

/** Permissions requested from Facebook Login. Override with META_SCOPES="a,b,c" if your app lacks some. */
export function metaScopes() {
  const override = process.env.META_SCOPES?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return override?.length ? override : DEFAULT_SCOPES;
}

const DEFAULT_SCOPES = [
  "public_profile",
  "pages_show_list",
  "pages_read_engagement",
  "pages_read_user_content",
  "pages_manage_posts",
  "pages_manage_engagement",
  "pages_manage_metadata",
  "read_insights",
  "business_management",
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_comments",
  "instagram_manage_insights",
];
