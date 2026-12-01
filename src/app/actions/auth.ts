"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { createSession, deleteCurrentSession } from "@/lib/session";
import { generateToken, hashToken } from "@/lib/tokens";
import { ForgotPasswordSchema, LoginSchema, RegisterSchema, ResetPasswordSchema, type FormState } from "@/lib/definitions";

const RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
// Used when the email is unknown so a failed login takes about as long as a wrong password.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", 12);

function str(formData: FormData, key: string) {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}

export async function register(_: FormState, formData: FormData): Promise<FormState> {
  const raw = {
    name: str(formData, "name"),
    email: str(formData, "email"),
    password: str(formData, "password"),
    confirmPassword: str(formData, "confirmPassword"),
  };
  const fields = { name: raw.name, email: raw.email };
  const parsed = RegisterSchema.safeParse(raw);
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors, fields };
  }

  const { name, email, password } = parsed.data;
  if (await prisma.user.findUnique({ where: { email } })) {
    return { errors: { email: ["An account with this email already exists"] }, fields };
  }

  // The very first account becomes the admin.
  const isFirst = (await prisma.user.count()) === 0;
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash: await bcrypt.hash(password, 12),
      role: isFirst ? "ADMIN" : "USER",
      lastLoginAt: new Date(),
    },
  });

  await createSession(user.id);
  redirect("/dashboard");
}

export async function login(_: FormState, formData: FormData): Promise<FormState> {
  const raw = { email: str(formData, "email"), password: str(formData, "password") };
  const fields = { email: raw.email };
  const parsed = LoginSchema.safeParse(raw);
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors, fields };
  }

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  const valid = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !valid) {
    return { message: "Invalid email or password", fields };
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await createSession(user.id);

  const next = str(formData, "next");
  redirect(next.startsWith("/dashboard") ? next : "/dashboard");
}

export async function logout() {
  await deleteCurrentSession();
  redirect("/login");
}

export async function forgotPassword(_: FormState, formData: FormData): Promise<FormState> {
  const raw = { email: str(formData, "email") };
  const parsed = ForgotPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors, fields: raw };
  }

  const genericMessage = "If an account exists for that email, a reset link has been sent.";
  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user) return { ok: true, message: genericMessage };

  const token = generateToken();
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
  await prisma.passwordResetToken.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    },
  });

  const link = `${process.env.APP_URL ?? "http://localhost:3000"}/reset-password?token=${token}`;
  // TODO: send this by email. Until an email provider is wired up, the link is logged (and shown in dev).
  console.log(`[auth] Password reset link for ${user.email}: ${link}`);

  return {
    ok: true,
    message: genericMessage,
    devLink: process.env.NODE_ENV !== "production" ? link : undefined,
  };
}

export async function resetPassword(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = ResetPasswordSchema.safeParse({
    token: str(formData, "token"),
    password: str(formData, "password"),
    confirmPassword: str(formData, "confirmPassword"),
  });
  if (!parsed.success) {
    return { errors: parsed.error.flatten().fieldErrors };
  }

  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(parsed.data.token) },
  });
  if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
    return { message: "This reset link is invalid or has expired. Request a new one." };
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await bcrypt.hash(parsed.data.password, 12) },
    }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    // Sign out everywhere after a reset.
    prisma.session.deleteMany({ where: { userId: record.userId } }),
  ]);

  redirect("/login?reset=1");
}
