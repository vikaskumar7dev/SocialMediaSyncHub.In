import "server-only";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const num = (v: string | undefined, fallback: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

function createClient() {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set");
  const url = new URL(raw);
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

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
