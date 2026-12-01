import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { currentTokenHash } from "@/lib/session";
import { revokeOtherSessions, revokeSession } from "@/app/actions/account";
import { ChangePasswordForm, ProfileForm } from "./forms";

import { FormSkeleton, SkeletonRegion } from "@/components/skeleton";
export const metadata: Metadata = { title: "Profile" };

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium",
  timeStyle: "short",
});

export default function ProfilePage() {
  return (
    <div className="w-full space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Profile</h1>
        <p className="mt-1 text-sm text-slate-500">Manage your account details, password and signed-in devices.</p>
      </div>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading profile…">
            <FormSkeleton fields={4} />
          </SkeletonRegion>
        }
      >
        <ProfileSections />
      </Suspense>
    </div>
  );
}

function Card({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-500">{description}</p>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

async function ProfileSections() {
  const user = await requireUser();
  const [sessions, current] = await Promise.all([
    prisma.session.findMany({
      where: { userId: user.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
    currentTokenHash(),
  ]);

  return (
    <>
      <Card title="Account" description="Your name is visible to other members.">
        <ProfileForm name={user.name} email={user.email} />
      </Card>

      <Card title="Password" description="Changing it signs out your other devices.">
        <ChangePasswordForm />
      </Card>

      <Card title="Active sessions" description="Devices currently signed in to your account.">
        <ul className="divide-y divide-slate-100">
          {sessions.map((s) => {
            const isCurrent = s.tokenHash === current;
            return (
              <li key={s.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {describeAgent(s.userAgent)}
                    {isCurrent && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">This device</span>}
                  </p>
                  <p className="text-xs text-slate-500">
                    {s.ipAddress ?? "Unknown IP"} · signed in {dateFmt.format(s.createdAt)}
                  </p>
                </div>
                {!isCurrent && (
                  <form action={revokeSession}>
                    <input type="hidden" name="sessionId" value={s.id} />
                    <button className="text-sm font-medium text-red-600 hover:text-red-500">Revoke</button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
        {sessions.length > 1 && (
          <form action={revokeOtherSessions} className="mt-4 border-t border-slate-100 pt-4">
            <button className="rounded-lg px-3 py-1.5 text-sm font-medium text-red-600 ring-1 ring-red-200 hover:bg-red-50">Sign out all other devices</button>
          </form>
        )}
      </Card>
    </>
  );
}

function describeAgent(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad/.test(ua)
        ? "iOS"
        : /Mac OS/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "Unknown OS";
  return `${browser} on ${os}`;
}
