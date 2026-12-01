import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "prisma/config";

const pgCandidates = [
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL,
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_POSTGRES_URL,
  process.env.DATABASE_URL,
];
const pgUrl = pgCandidates.find((v) => v && /^postgres(ql)?:\/\//i.test(v.trim()))?.trim();
const usePostgres = Boolean(pgUrl) || process.env.VERCEL === "1" || process.env.PRISMA_PROVIDER === "postgresql";

if (usePostgres) {
  const mysqlSchemaPath = path.resolve("prisma/schema.prisma");
  const pgSchemaPath = path.resolve("prisma/schema.postgres.prisma");
  if (fs.existsSync(mysqlSchemaPath)) {
    const next = fs.readFileSync(mysqlSchemaPath, "utf8").replace('provider = "mysql"', 'provider = "postgresql"');
    const prev = fs.existsSync(pgSchemaPath) ? fs.readFileSync(pgSchemaPath, "utf8") : null;
    if (prev !== next) fs.writeFileSync(pgSchemaPath, next);
  }
}

export default defineConfig({
  schema: usePostgres ? "prisma/schema.postgres.prisma" : "prisma/schema.prisma",
  migrations: {
    path: usePostgres ? "prisma/migrations-pg" : "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: usePostgres
      ? pgUrl || "postgresql://build:build@127.0.0.1:5432/build"
      : process.env.DATABASE_URL || "mysql://build:build@127.0.0.1:3306/build",
  },
});
