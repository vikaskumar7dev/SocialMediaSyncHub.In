import "server-only";
import { prisma } from "./db";
import { accountScope, activityScope, postScope } from "./brand";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Dashboard numbers, limited to the brand selected in the sidebar. */
export async function getDashboardStats(userId: string) {
  const now = new Date();
  const monthAgo = new Date(now.getTime() - 30 * DAY_MS);
  const [acc, post, act] = await Promise.all([accountScope(userId), postScope(userId), activityScope(userId)]);

  const [accounts, published, byStatus, upcoming, recentActivity] = await Promise.all([
    prisma.socialAccount.findMany({
      where: { ...acc, status: { not: "DISCONNECTED" } },
      select: {
        id: true,
        name: true,
        username: true,
        platform: true,
        pictureUrl: true,
        followers: true,
        status: true,
      },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
    }),
    prisma.post.count({
      where: { ...post, status: "PUBLISHED", publishedAt: { gte: monthAgo } },
    }),
    // One grouped query instead of three separate counts.
    prisma.post.groupBy({
      by: ["status"],
      where: { ...post, status: { in: ["SCHEDULED", "FAILED", "REMOVED"] } },
      _count: true,
    }),
    prisma.post.findMany({
      where: { ...post, status: "SCHEDULED" },
      orderBy: { scheduledAt: "asc" },
      take: 5,
      include: {
        account: {
          select: {
            name: true,
            username: true,
            platform: true,
            pictureUrl: true,
          },
        },
      },
    }),
    prisma.activityLog.findMany({
      where: act,
      orderBy: { createdAt: "desc" },
      take: 6,
      include: {
        account: { select: { name: true, platform: true, username: true } },
      },
    }),
  ]);

  const n = (status: string) => byStatus.find((r) => r.status === status)?._count ?? 0;
  const [scheduled, failed, removed] = [n("SCHEDULED"), n("FAILED"), n("REMOVED")];

  return {
    accounts,
    followers: accounts.reduce((s, a) => s + (a.followers ?? 0), 0),
    needsAttention: accounts.filter((a) => a.status !== "ACTIVE").length,
    published,
    scheduled,
    failed,
    removed,
    upcoming,
    recentActivity,
  };
}

export async function getPublishingStats(userId: string, days: number) {
  const since = new Date(Date.now() - days * DAY_MS);
  const post = await postScope(userId);
  const [published, failed, byStatus] = await Promise.all([
    prisma.post.count({
      where: { ...post, status: "PUBLISHED", publishedAt: { gte: since } },
    }),
    prisma.post.count({
      where: { ...post, status: "FAILED", updatedAt: { gte: since } },
    }),
    prisma.post.groupBy({
      by: ["status"],
      where: { ...post, status: { in: ["SCHEDULED", "DRAFT"] } },
      _count: true,
    }),
  ]);
  const scheduled = byStatus.find((r) => r.status === "SCHEDULED")?._count ?? 0;
  const drafts = byStatus.find((r) => r.status === "DRAFT")?._count ?? 0;
  return { published, scheduled, failed, drafts };
}
