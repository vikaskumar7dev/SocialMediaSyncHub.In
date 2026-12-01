import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { prisma } from "./db";
import type { Prisma } from "@/generated/prisma/client";

export const BRAND_COOKIE = "brand";
/** Cookie value meaning "accounts that don't belong to any brand". */
export const UNASSIGNED = "none";

/**
 * The brand selected in the sidebar switcher (per browser, stored in a cookie).
 * Returns null for "All brands". Unknown/foreign brand ids are ignored.
 */
export const getActiveBrand = cache(async (userId: string) => {
  const value = (await cookies()).get(BRAND_COOKIE)?.value;
  if (!value || value === "all") return null;
  if (value === UNASSIGNED) return { id: UNASSIGNED, name: "No brand", color: "#94A3B8" };
  const brand = await prisma.brand.findFirst({
    where: { id: value, userId },
    select: { id: true, name: true, color: true },
  });
  return brand;
});

/** Prisma filter for the social accounts visible under the active brand. */
export async function accountScope(userId: string): Promise<Prisma.SocialAccountWhereInput> {
  const brand = await getActiveBrand(userId);
  if (!brand) return { userId };
  return { userId, brandId: brand.id === UNASSIGNED ? null : brand.id };
}

/** Same scope, for models that relate to an account (posts, activity...). */
export async function postScope(userId: string): Promise<Prisma.PostWhereInput> {
  const brand = await getActiveBrand(userId);
  if (!brand) return { userId };
  return {
    userId,
    account: { brandId: brand.id === UNASSIGNED ? null : brand.id },
  };
}

export async function activityScope(userId: string): Promise<Prisma.ActivityLogWhereInput> {
  const brand = await getActiveBrand(userId);
  if (!brand) return { userId };
  // Account-less entries (logins, uploads...) are shown under every brand.
  return {
    userId,
    OR: [{ accountId: null }, { account: { brandId: brand.id === UNASSIGNED ? null : brand.id } }],
  };
}
