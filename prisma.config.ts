import "dotenv/config";
import { defineConfig } from "prisma/config";

const candidates = [
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL,
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_POSTGRES_URL,
  process.env.DATABASE_URL,
];
const datasourceUrl =
  candidates.find((v) => v && /^postgres(ql)?:\/\//i.test(v.trim()))?.trim() ||
  "postgresql://build:build@127.0.0.1:5432/build";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: datasourceUrl,
  },
});
