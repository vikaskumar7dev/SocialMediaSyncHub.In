import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { PageHeader } from "@/components/social";
import { BrandsManager } from "./brands-manager";

import { CardGridSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Brands & groups" };

export default function BrandsPage() {
  return (
    <div className="w-full space-y-4">
      <PageHeader
        title="Brands & groups"
        description="Brands keep each client's accounts and data separate (switch brands in the sidebar). Groups let you pick several accounts at once when posting."
      />
      <Suspense
        fallback={
          <SkeletonRegion label="Loading brands…">
            <CardGridSkeleton count={3} />
          </SkeletonRegion>
        }
      >
        <Loader />
      </Suspense>
    </div>
  );
}

async function Loader() {
  const user = await requireUser();
  const [brands, accounts, groups] = await Promise.all([
    prisma.brand.findMany({
      where: { userId: user.id },
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true },
    }),
    prisma.socialAccount.findMany({
      where: { userId: user.id, status: { not: "DISCONNECTED" } },
      orderBy: [{ platform: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        username: true,
        platform: true,
        pictureUrl: true,
        brandId: true,
      },
    }),
    prisma.accountGroup.findMany({
      where: { userId: user.id },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        brandId: true,
        members: { select: { accountId: true } },
      },
    }),
  ]);
  return (
    <BrandsManager
      brands={brands}
      accounts={accounts}
      groups={groups.map((g) => ({
        id: g.id,
        name: g.name,
        brandId: g.brandId,
        accountIds: g.members.map((m) => m.accountId),
      }))}
    />
  );
}
