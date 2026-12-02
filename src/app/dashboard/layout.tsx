import { Suspense } from "react";
import { logout } from "@/app/actions/auth";
import { requireUser } from "@/lib/dal";
import { prisma } from "@/lib/db";
import { getActiveBrand } from "@/lib/brand";
import { Nav, type NavGroup } from "./nav";
import { BrandSwitcher } from "./brand-switcher";
import { NavProgress } from "@/components/nav-progress";
import { Skeleton } from "@/components/skeleton";
import { Shell } from "./shell";
import { UserMenuButton } from "./user-menu";

// Applies the saved sidebar mode before first paint (read by the sb-collapsed / sb-hidden CSS variants).
const SIDEBAR_BOOT = `try{var m=localStorage.getItem("smsh:sidebar");document.documentElement.dataset.sidebar=(m==="collapsed"||m==="hidden")?m:"expanded"}catch(e){document.documentElement.dataset.sidebar="expanded"}`;

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SIDEBAR_BOOT }} />
      <Suspense>
        <NavProgress />
      </Suspense>
      <Shell
        sidebar={
          <Suspense
            fallback={
              <div className="space-y-2" aria-hidden>
                <Skeleton className="h-8 w-full rounded-lg" />
                {Array.from({ length: 9 }, (_, i) => (
                  <Skeleton key={i} className={`h-7 ${i % 3 === 0 ? "mt-4 w-1/2" : "w-full"}`} />
                ))}
              </div>
            }
          >
            <SideNav />
          </Suspense>
        }
        user={
          <Suspense fallback={<div className="h-8 w-8 animate-pulse rounded-full bg-slate-100" />}>
            <UserMenu />
          </Suspense>
        }
      >
        {children}
      </Shell>
    </>
  );
}

async function SideNav() {
  const user = await requireUser();
  const [brands, unassigned, active] = await Promise.all([
    prisma.brand.findMany({
      where: { userId: user.id },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        color: true,
        _count: { select: { accounts: true } },
      },
    }),
    prisma.socialAccount.count({ where: { userId: user.id, brandId: null } }),
    getActiveBrand(user.id),
  ]);

  const groups: NavGroup[] = [
    {
      id: "home",
      items: [{ href: "/dashboard", label: "Overview", icon: "home", exact: true }],
    },
    {
      id: "publish",
      label: "Publish",
      items: [
        {
          href: "/dashboard/social/compose",
          label: "Create post",
          icon: "pen",
        },
        {
          href: "/dashboard/social/calendar",
          label: "Calendar",
          icon: "calendar",
        },
        { href: "/dashboard/social/posts", label: "Posts", icon: "list" },
      ],
    },
    {
      id: "engage",
      label: "Engage",
      items: [{ href: "/dashboard/social/inbox", label: "Inbox", icon: "chat" }],
    },
    {
      id: "ai",
      label: "AI studio",
      items: [
        { href: "/dashboard/clips", label: "Clips", icon: "scissors" },
        { href: "/dashboard/ai", label: "Models & keys", icon: "sparkle" },
      ],
    },
    {
      id: "automate",
      label: "Automate",
      items: [
        { href: "/dashboard/automations", label: "Automations", icon: "bolt", exact: true },
        { href: "/dashboard/automations/runs", label: "Run history", icon: "clock" },
        { href: "/dashboard/automations/connectors", label: "Connectors", icon: "plug" },
      ],
    },
    {
      id: "analyze",
      label: "Analyze",
      items: [
        { href: "/dashboard/social/reports", label: "Reports", icon: "chart" },
        {
          href: "/dashboard/social/activity",
          label: "Activity",
          icon: "activity",
        },
      ],
    },
    {
      id: "accounts",
      label: "Accounts",
      items: [
        {
          href: "/dashboard/social",
          label: "Social accounts",
          icon: "link",
          exact: true,
        },
        {
          href: "/dashboard/social/brands",
          label: "Brands & groups",
          icon: "tag",
        },
        {
          href: "/dashboard/social/connections",
          label: "Connections",
          icon: "plug",
        },
        {
          href: "/dashboard/social/meta",
          label: "Meta account",
          icon: "shield",
        },
        {
          href: "/dashboard/social/whatsapp",
          label: "WhatsApp",
          icon: "phone",
        },
      ],
    },
    {
      id: "settings",
      label: "Settings",
      items: [
        { href: "/dashboard/profile", label: "Profile", icon: "user" },
        ...(user.role === "ADMIN"
          ? [
              {
                href: "/dashboard/users",
                label: "Users",
                icon: "users",
              } as const,
            ]
          : []),
      ],
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <BrandSwitcher
        brands={brands.map((b) => ({
          id: b.id,
          name: b.name,
          color: b.color,
          accounts: b._count.accounts,
        }))}
        active={active?.id ?? "all"}
        unassigned={brands.length ? unassigned : 0}
      />
      <Nav groups={groups} />
    </div>
  );
}

async function UserMenu() {
  const user = await requireUser();
  const initials = user.name
    .split(/s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  return <UserMenuButton name={user.name} email={user.email} initials={initials} isAdmin={user.role === "ADMIN"} signOut={logout} />;
}
