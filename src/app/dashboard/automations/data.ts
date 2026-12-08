import "server-only";
import { prisma } from "@/lib/db";
import { publicBaseUrl } from "@/lib/public-media";
import type { BuilderAccount, BuilderConnector } from "./builder";

/** Accounts and connectors offered in the builder. */
export async function builderData(userId: string): Promise<{ accounts: BuilderAccount[]; connectors: BuilderConnector[] }> {
  const [accounts, connectors] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { userId, status: "ACTIVE" },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
      select: { id: true, name: true, username: true, platform: true },
    }),
    prisma.connector.findMany({ where: { userId, type: { not: "yt_cookies" } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, type: true } }),
  ]);
  return { accounts, connectors };
}

/** Public URL other apps call for a webhook-triggered automation. */
export const hookUrl = (token: string) => `${publicBaseUrl()}/api/automations/hook/${token}`;
