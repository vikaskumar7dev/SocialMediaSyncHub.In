import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/dal";
import { Pagination, readPaging } from "@/components/pagination";
import { RowsSkeleton, SkeletonRegion } from "@/components/skeleton";
import { SearchBox } from "@/components/search-box";
import type { Prisma } from "@/generated/prisma/client";

export const metadata: Metadata = { title: "Users" };

const dateFmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

export default function UsersPage({ searchParams }: PageProps<"/dashboard/users">) {
  return (
    <div className="w-full space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Users</h1>
        <p className="mt-1 text-sm text-slate-500">Everyone with an account on the platform. Admins only.</p>
      </div>
      <Suspense
        fallback={
          <SkeletonRegion label="Loading users…">
            <RowsSkeleton rows={8} avatar />
          </SkeletonRegion>
        }
      >
        <UsersTable searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function UsersTable({ searchParams }: { searchParams: PageProps<"/dashboard/users">["searchParams"] }) {
  await requireAdmin();
  const sp = await searchParams;
  const { page, pageSize, skip, take } = readPaging(sp);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const where: Prisma.UserWhereInput = q ? { OR: [{ name: { contains: q } }, { email: { contains: q } }] } : {};
  const now = new Date();
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      skip,
      take,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        lastLoginAt: true,
        _count: { select: { sessions: { where: { expiresAt: { gt: now } } } } },
      },
    }),
    prisma.user.count({ where }),
  ]);

  return (
    <div className="space-y-4">
      <SearchBox placeholder="Search name or email…" defaultValue={q} />
      <div className="overflow-x-auto rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Role</th>
              <th className="px-5 py-3">Joined</th>
              <th className="px-5 py-3">Last sign-in</th>
              <th className="px-5 py-3 text-right">Sessions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="px-5 py-3">
                  <p className="font-medium text-slate-900">{u.name}</p>
                  <p className="text-xs text-slate-500">{u.email}</p>
                </td>
                <td className="px-5 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${
                      u.role === "ADMIN" ? "bg-amber-50 text-amber-700 ring-amber-200" : "bg-slate-100 text-slate-600 ring-slate-200"
                    }`}
                  >
                    {u.role}
                  </span>
                </td>
                <td className="px-5 py-3 text-slate-600">{dateFmt.format(u.createdAt)}</td>
                <td className="px-5 py-3 text-slate-600">{u.lastLoginAt ? dateFmt.format(u.lastLoginAt) : "—"}</td>
                <td className="px-5 py-3 text-right tabular-nums text-slate-600">{u._count.sessions}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {users.length === 0 && <p className="p-6 text-center text-sm text-slate-500">No users match.</p>}
      </div>
      <Pagination basePath="/dashboard/users" searchParams={sp} page={page} pageSize={pageSize} total={total} noun="users" />
    </div>
  );
}
