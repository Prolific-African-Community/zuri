import { authConfigured, SESSION_COOKIE } from "@/lib/auth";
import { resolveSession } from "@/lib/access-accounts";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

export const currentSession = cache(async () =>
  resolveSession((await cookies()).get(SESSION_COOKIE)?.value),
);

export async function requireIdentity() {
  if (!authConfigured()) redirect("/login?error=config");
  const session = await currentSession();
  if (!session) redirect("/login");
  return session;
}

// Existing modules use this guard and remain administrator-only.
export async function requireSession() {
  const session = await requireIdentity();
  if (!session.admin) notFound();
  return session;
}
