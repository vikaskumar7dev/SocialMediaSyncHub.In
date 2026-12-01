"use server";

import { z } from "zod";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { BRAND_COOKIE, UNASSIGNED } from "@/lib/brand";

type Result = { ok: boolean; message?: string };

const name = z.string().trim().min(1, "Enter a name").max(80, "Names can be at most 80 characters");
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour");

/** Sidebar brand switcher. "all" = every brand, "none" = accounts without a brand. */
export async function setActiveBrand(brandId: string): Promise<void> {
  const user = await requireUser();
  let value = "all";
  if (brandId === UNASSIGNED) value = UNASSIGNED;
  else if (brandId && brandId !== "all") {
    const ok = await prisma.brand.count({ where: { id: brandId, userId: user.id } });
    if (ok) value = brandId;
  }
  (await cookies()).set(BRAND_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 86400,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/dashboard", "layout");
}

// ─── Brands ──────────────────────────────────────────────────────────────

export async function createBrand(input: { name: string; color: string }): Promise<Result & { id?: string }> {
  const user = await requireUser();
  const n = name.safeParse(input.name);
  const c = color.safeParse(input.color);
  if (!n.success) return { ok: false, message: n.error.issues[0].message };
  if (!c.success) return { ok: false, message: c.error.issues[0].message };
  if ((await prisma.brand.count({ where: { userId: user.id } })) >= 100) return { ok: false, message: "You can have up to 100 brands." };
  if (await prisma.brand.findUnique({ where: { userId_name: { userId: user.id, name: n.data } } }))
    return { ok: false, message: "A brand with this name already exists." };
  const b = await prisma.brand.create({ data: { userId: user.id, name: n.data, color: c.data } });
  revalidatePath("/dashboard", "layout");
  return { ok: true, id: b.id };
}

export async function updateBrand(id: string, input: { name: string; color: string }): Promise<Result> {
  const user = await requireUser();
  const n = name.safeParse(input.name);
  const c = color.safeParse(input.color);
  if (!n.success) return { ok: false, message: n.error.issues[0].message };
  if (!c.success) return { ok: false, message: c.error.issues[0].message };
  const clash = await prisma.brand.findFirst({ where: { userId: user.id, name: n.data, NOT: { id } } });
  if (clash) return { ok: false, message: "A brand with this name already exists." };
  const r = await prisma.brand.updateMany({ where: { id, userId: user.id }, data: { name: n.data, color: c.data } });
  if (!r.count) return { ok: false, message: "Brand not found." };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

/** Deleting a brand keeps its accounts and groups; they just become "No brand". */
export async function deleteBrand(id: string): Promise<Result> {
  const user = await requireUser();
  const r = await prisma.brand.deleteMany({ where: { id, userId: user.id } });
  if (!r.count) return { ok: false, message: "Brand not found." };
  const jar = await cookies();
  if (jar.get(BRAND_COOKIE)?.value === id) jar.set(BRAND_COOKIE, "all", { httpOnly: true, sameSite: "lax", path: "/" });
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function setAccountBrand(accountId: string, brandId: string | null): Promise<Result> {
  const user = await requireUser();
  if (brandId && !(await prisma.brand.count({ where: { id: brandId, userId: user.id } }))) return { ok: false, message: "Brand not found." };
  const r = await prisma.socialAccount.updateMany({ where: { id: accountId, userId: user.id }, data: { brandId } });
  if (!r.count) return { ok: false, message: "Account not found." };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

// ─── Account groups ──────────────────────────────────────────────────────

const GroupInput = z.object({
  name,
  brandId: z.string().nullable(),
  accountIds: z.array(z.string()).min(1, "Choose at least one account").max(100),
});

async function checkGroupInput(userId: string, input: z.infer<typeof GroupInput>) {
  if (input.brandId && !(await prisma.brand.count({ where: { id: input.brandId, userId } }))) return "Brand not found.";
  const owned = await prisma.socialAccount.count({ where: { id: { in: input.accountIds }, userId } });
  if (owned !== new Set(input.accountIds).size) return "One of the accounts was not found.";
  return null;
}

export async function saveGroup(id: string | null, input: { name: string; brandId: string | null; accountIds: string[] }): Promise<Result> {
  const user = await requireUser();
  const parsed = GroupInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };
  const problem = await checkGroupInput(user.id, parsed.data);
  if (problem) return { ok: false, message: problem };
  const d = parsed.data;
  const clash = await prisma.accountGroup.findFirst({ where: { userId: user.id, name: d.name, ...(id ? { NOT: { id } } : {}) } });
  if (clash) return { ok: false, message: "A group with this name already exists." };

  if (id) {
    const g = await prisma.accountGroup.findFirst({ where: { id, userId: user.id } });
    if (!g) return { ok: false, message: "Group not found." };
    await prisma.$transaction([
      prisma.accountGroup.update({ where: { id }, data: { name: d.name, brandId: d.brandId } }),
      prisma.accountGroupMember.deleteMany({ where: { groupId: id } }),
      prisma.accountGroupMember.createMany({ data: [...new Set(d.accountIds)].map((accountId) => ({ groupId: id, accountId })) }),
    ]);
  } else {
    if ((await prisma.accountGroup.count({ where: { userId: user.id } })) >= 200) return { ok: false, message: "You can have up to 200 groups." };
    await prisma.accountGroup.create({
      data: { userId: user.id, name: d.name, brandId: d.brandId, members: { create: [...new Set(d.accountIds)].map((accountId) => ({ accountId })) } },
    });
  }
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function deleteGroup(id: string): Promise<Result> {
  const user = await requireUser();
  const r = await prisma.accountGroup.deleteMany({ where: { id, userId: user.id } });
  if (!r.count) return { ok: false, message: "Group not found." };
  revalidatePath("/dashboard", "layout");
  return { ok: true };
}
