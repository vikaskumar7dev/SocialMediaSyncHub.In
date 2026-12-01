import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/dal";

function csvCell(v: unknown) {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  // Guard against spreadsheet formula injection.
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// CSV of the signed-in user's posts (all statuses).
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));

  const posts = await prisma.post.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    include: { account: { select: { platform: true, name: true, username: true } } },
  });

  const header = ["created_at", "platform", "account", "status", "scheduled_at", "published_at", "message", "link", "image_url", "permalink", "error"];
  const lines = posts.map((p) =>
    [
      p.createdAt,
      p.account.platform,
      p.account.platform === "INSTAGRAM" && p.account.username ? `@${p.account.username}` : p.account.name,
      p.status,
      p.scheduledAt,
      p.publishedAt,
      p.message,
      p.link,
      p.imageUrl,
      p.permalink,
      p.error,
    ]
      .map(csvCell)
      .join(","),
  );

  const body = "﻿" + [header.join(","), ...lines].join("\r\n");
  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="socialmediasynchub-posts-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
