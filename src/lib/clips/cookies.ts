import "server-only";
import { prisma } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";

/**
 * YouTube sign-in cookies for yt-dlp ("Sign in to confirm you're not a bot").
 * Stored encrypted in the Connector table under a reserved type, hidden from the automation connectors list.
 */
export const YT_COOKIES_TYPE = "yt_cookies";
const MAX_BYTES = 100_000;

/** Keeps only YouTube/Google lines of a Netscape cookies.txt. Returns null when there are none. */
export function parseCookiesTxt(raw: string): { text: string; count: number; expires: Date | null } | null {
  const lines = raw.replace(/^﻿/, "").split(/\r?\n/);
  const keep: string[] = [];
  let latest = 0;
  for (const line of lines) {
    const l = line.replace(/^#HttpOnly_/, "");
    if (!l || l.startsWith("#")) continue;
    const f = l.split("\t");
    if (f.length < 7) continue;
    const domain = f[0].toLowerCase();
    if (!/(^|\.)(youtube\.com|google\.com)$/.test(domain.replace(/^\./, ""))) continue;
    keep.push(line);
    const exp = Number(f[4]);
    if (exp > latest) latest = exp;
  }
  if (!keep.some((l) => l.toLowerCase().includes("youtube.com"))) return null;
  const text = ["# Netscape HTTP Cookie File", ...keep, ""].join("\n");
  return { text, count: keep.length, expires: latest > 0 ? new Date(latest * 1000) : null };
}

export async function saveYoutubeCookies(userId: string, raw: string) {
  if (raw.length > 2_000_000) throw new Error("That file is too big for a cookies.txt.");
  const parsed = parseCookiesTxt(raw);
  if (!parsed) throw new Error("No youtube.com cookies found. Export cookies.txt (Netscape format) while signed in to YouTube.");
  if (parsed.text.length > MAX_BYTES) throw new Error("The YouTube cookies are too large. Export cookies for youtube.com only.");
  const hint = `${parsed.count} cookies · saved ${new Date().toISOString().slice(0, 10)}`;
  await prisma.$transaction([
    prisma.connector.deleteMany({ where: { userId, type: YT_COOKIES_TYPE } }),
    prisma.connector.create({ data: { userId, type: YT_COOKIES_TYPE, name: "YouTube cookies", configEnc: encrypt(parsed.text), hint } }),
  ]);
}

export async function removeYoutubeCookies(userId: string) {
  await prisma.connector.deleteMany({ where: { userId, type: YT_COOKIES_TYPE } });
}

export async function youtubeCookiesInfo(userId: string) {
  const c = await prisma.connector.findFirst({ where: { userId, type: YT_COOKIES_TYPE }, select: { hint: true, lastError: true } });
  return c ? { hint: c.hint ?? "", lastError: c.lastError } : null;
}

export async function getYoutubeCookies(userId: string): Promise<string | null> {
  const c = await prisma.connector.findFirst({ where: { userId, type: YT_COOKIES_TYPE } });
  if (!c) return null;
  try {
    return decrypt(c.configEnc);
  } catch {
    return null;
  }
}

export async function markYoutubeCookies(userId: string, error: string | null) {
  await prisma.connector.updateMany({ where: { userId, type: YT_COOKIES_TYPE }, data: { lastUsedAt: new Date(), lastError: error } });
}
