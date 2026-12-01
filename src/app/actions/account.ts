"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { currentTokenHash } from "@/lib/session";
import { ChangePasswordSchema, ProfileSchema, type FormState } from "@/lib/definitions";

export async function updateProfile(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = ProfileSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors };

  await prisma.user.update({ where: { id: user.id }, data: { name: parsed.data.name } });
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: "Profile updated" };
}

export async function changePassword(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireUser();
  const parsed = ChangePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors };

  const record = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  if (!(await bcrypt.compare(parsed.data.currentPassword, record.passwordHash))) {
    return { errors: { currentPassword: ["Current password is incorrect"] } };
  }

  const keep = (await currentTokenHash()) ?? "";
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 12) },
    }),
    // Keep this device signed in, sign out all others.
    prisma.session.deleteMany({ where: { userId: user.id, NOT: { tokenHash: keep } } }),
  ]);
  revalidatePath("/dashboard/profile");
  return { ok: true, message: "Password changed. Other devices were signed out." };
}

export async function revokeSession(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("sessionId") ?? "");
  await prisma.session.deleteMany({ where: { id, userId: user.id } });
  revalidatePath("/dashboard/profile");
}

export async function revokeOtherSessions() {
  const user = await requireUser();
  const keep = (await currentTokenHash()) ?? "";
  await prisma.session.deleteMany({ where: { userId: user.id, NOT: { tokenHash: keep } } });
  revalidatePath("/dashboard/profile");
}
