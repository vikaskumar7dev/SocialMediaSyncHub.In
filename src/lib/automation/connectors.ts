import "server-only";
import { createHmac } from "node:crypto";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { apiFetch } from "@/lib/http";
import { CONNECTOR_TYPES, type ConnectorType } from "./types";

// Free outgoing connectors: Slack / Discord / Google Chat incoming webhooks, Telegram bots, generic webhooks.
// Secrets (webhook URLs, bot tokens) are stored encrypted, exactly like platform access tokens.

type Config = Record<string, string>;

const ALLOWED_HOSTS: Partial<Record<ConnectorType, RegExp>> = {
  slack: /^hooks\.slack\.com$/,
  discord: /^(discord|discordapp)\.com$/,
  google_chat: /^chat\.googleapis\.com$/,
};

/** Rejects non-https URLs and private/loopback hosts, so a connector can't be pointed at internal services. */
function publicHttpsUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("Enter a valid URL.");
  }
  if (u.protocol !== "https:") throw new Error("The URL must start with https://");
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.startsWith("[")
  ) {
    throw new Error("Private or local addresses can't be used.");
  }
  return u;
}

/** Validates the fields for a connector type and returns the cleaned config plus a safe display hint. */
export function validateConnector(type: string, input: Config): { config: Config; hint: string } {
  const def = CONNECTOR_TYPES.find((c) => c.type === type);
  if (!def) throw new Error("Unknown connector type.");
  const config: Config = {};
  for (const f of def.fields) {
    const v = (input[f.key] ?? "").trim();
    if (!v && !f.optional) throw new Error(`${f.label} is required.`);
    if (v) config[f.key] = v.slice(0, 2000);
  }
  if (type === "telegram") {
    if (!/^\d{5,}:[\w-]{20,}$/.test(config.token)) throw new Error("That doesn't look like a Telegram bot token (123456:ABC…).");
    if (!/^(-?\d{3,}|@[\w]{4,})$/.test(config.chatId)) throw new Error("Chat ID must be a number (e.g. -100123…) or @channelname.");
    return { config, hint: `bot …${config.token.slice(-4)} → ${config.chatId}` };
  }
  const u = publicHttpsUrl(config.url);
  const allowed = ALLOWED_HOSTS[type as ConnectorType];
  if (allowed && !allowed.test(u.hostname)) throw new Error(`This isn't a ${def.label} webhook URL.`);
  return { config, hint: `${u.hostname}/…${u.pathname.slice(-4)}` };
}

export const encryptConfig = (c: Config) => encrypt(JSON.stringify(c));
const readConfig = (enc: string) => JSON.parse(decrypt(enc)) as Config;

async function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  const payload = JSON.stringify(body);
  const res = await apiFetch("Connector", url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: payload }, "write");
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`${res.status} ${res.statusText}${text ? `: ${text}` : ""}`);
  }
}

/** Sends a text message (and structured data for webhooks) through a stored connector. */
export async function sendToConnector(userId: string, connectorId: string, text: string, data: Record<string, unknown> = {}) {
  const c = await prisma.connector.findFirst({ where: { id: connectorId, userId, type: { not: "yt_cookies" } } });
  if (!c) throw new Error("Connector not found (it may have been deleted).");
  const cfg = readConfig(c.configEnc);
  const message = text.trim() || "(empty message)";
  try {
    switch (c.type) {
      case "slack":
        await post(cfg.url, { text: message.slice(0, 39_000) });
        break;
      case "discord":
        await post(cfg.url, { content: message.slice(0, 2000), allowed_mentions: { parse: [] } });
        break;
      case "google_chat":
        await post(cfg.url, { text: message.slice(0, 4000) });
        break;
      case "telegram":
        await post(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
          chat_id: cfg.chatId,
          text: message.slice(0, 4096),
          disable_web_page_preview: false,
        });
        break;
      case "webhook": {
        const body = { source: "SocialMediaSyncHub", text: message, data, sentAt: new Date().toISOString() };
        const sig = cfg.secret ? { "X-Signature": `sha256=${createHmac("sha256", cfg.secret).update(JSON.stringify(body)).digest("hex")}` } : undefined;
        await post(publicHttpsUrl(cfg.url).toString(), body, sig);
        break;
      }
      default:
        throw new Error(`Unsupported connector type ${c.type}`);
    }
    await prisma.connector.update({ where: { id: c.id }, data: { lastUsedAt: new Date(), lastError: null } });
  } catch (e) {
    // Never echo a URL/token back in the error: they're secrets.
    const msg = ((e as Error).message || "Send failed").replaceAll(cfg.url ?? "\u0000", "[url]").replaceAll(cfg.token ?? "\u0000", "[token]");
    await prisma.connector.update({ where: { id: c.id }, data: { lastError: msg } });
    throw new Error(`${c.name}: ${msg}`);
  }
}
