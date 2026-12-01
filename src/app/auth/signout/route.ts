import { NextResponse, type NextRequest } from "next/server";
import { deleteCurrentSession } from "@/lib/session";

// Clears an invalid/expired session cookie. Server Components can't modify cookies,
// so the DAL redirects here when the cookie no longer matches a session.
export async function GET(req: NextRequest) {
  await deleteCurrentSession();
  return NextResponse.redirect(new URL("/login?expired=1", req.url));
}
