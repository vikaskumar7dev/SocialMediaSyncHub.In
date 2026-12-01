import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

// Creates a demo admin account for local development (idempotent).
const pgUrl = [
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_DATABASE_URL,
  process.env.SOCIAL_MEDIA_SYNC_HUB_IN_POSTGRES_URL,
  process.env.DATABASE_URL,
].find((v) => v && /^postgres(ql)?:\/\//i.test(v.trim()));

const prisma = pgUrl
  ? new PrismaClient({ adapter: new PrismaPg({ connectionString: pgUrl.trim() }) })
  : new PrismaClient({ adapter: new PrismaMariaDb(process.env.DATABASE_URL!) });

async function main() {
  const email = "admin@example.com";
  const password = "Admin@12345";
  await prisma.user.upsert({
    where: { email },
    update: {},
    create: { name: "Admin User", email, role: "ADMIN", passwordHash: await bcrypt.hash(password, 12) },
  });
  console.log(`Seeded admin: ${email} / ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
