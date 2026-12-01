import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function getConnectionString() {
  const candidates = [
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL_POOLED,
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL,
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_POSTGRES_URL,
    process.env.DATABASE_URL,
  ];
  const url = candidates.find((v) => v && /^postgres(ql)?:\/\//i.test(v.trim()));
  if (!url) throw new Error("A PostgreSQL connection string (DATABASE_URL) is not set");
  return url.trim();
}

function createClient() {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: getConnectionString(),
    }),
  });
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = (globalForPrisma.prisma ??= createClient());
    const value = Reflect.get(client, prop, client);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
