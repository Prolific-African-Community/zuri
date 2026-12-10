import { SESSION_COOKIE, authConfigured, readSessionToken } from "@/lib/auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Gate for everything under /dashboard, including the Server Action POSTs those
 * pages issue. Actions re-check the session themselves as well.
 */
export async function proxy(request: NextRequest) {
  // Misconfiguration must lock the app, never open it.
  if (!authConfigured()) {
    return NextResponse.redirect(new URL("/login?error=config", request.url));
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const session = await readSessionToken(token);
  if (session) {
    const path = request.nextUrl.pathname;
    if (session.admin || path === "/dashboard/billing" || path.startsWith("/dashboard/billing/"))
      return NextResponse.next();
    if (path === "/dashboard" && request.method === "GET")
      return NextResponse.redirect(new URL("/dashboard/billing", request.url));
    return new NextResponse("Forbidden", { status: 403 });
  }

  if (request.method !== "GET") {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const url = new URL("/login", request.url);
  url.searchParams.set("from", request.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/dashboard/:path*", "/api/:path*"],
};
