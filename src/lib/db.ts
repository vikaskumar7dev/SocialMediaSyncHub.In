import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

function normalizePostgresSsl(raw: string) {
  const url = new URL(raw);
  const mode = url.searchParams.get("sslmode");
  if (mode && ["prefer", "require", "verify-ca"].includes(mode) && !url.searchParams.has("uselibpqcompat")) {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}

function resolveDatabaseUrl() {
  const pgCandidates = [
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL_POOLED,
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL,
    process.env.SOCIAL_MEDIA_SYNC_HUB_IN_POSTGRES_URL,
    process.env.DATABASE_URL,
  ];
  const pgUrl = pgCandidates.find((v) => v && /^postgres(ql)?:\/\//i.test(v.trim()));
  if (pgUrl) return { kind: "postgres" as const, url: normalizePostgresSsl(pgUrl.trim()) };

  const raw = process.env.DATABASE_URL?.trim();
  if (!raw) throw new Error("DATABASE_URL is not set");
  return { kind: "mysql" as const, url: raw };
}

function createClient() {
  const resolved = resolveDatabaseUrl();
  if (resolved.kind === "postgres") {
    return new PrismaClient({
      adapter: new PrismaPg({ connectionString: resolved.url }),
    });
  }

  const url = new URL(resolved.url);
  return new PrismaClient({
    adapter: new PrismaMariaDb({
      host: url.hostname,
      port: Number(url.port) || 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.replace(/^\//, ""),
      // Pages run several queries in parallel; the driver default (10) queues them under load.
      connectionLimit: num(process.env.DB_POOL_SIZE, 20),
      // How long a query may wait for a free connection before failing.
      acquireTimeout: num(process.env.DB_ACQUIRE_TIMEOUT_MS, 15_000),
      connectTimeout: num(process.env.DB_CONNECT_TIMEOUT_MS, 5_000),
      // Close idle connections after 5 minutes, keep a couple warm.
      idleTimeout: 300,
      minimumIdle: 2,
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
