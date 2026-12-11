import { authConfigured, SESSION_COOKIE } from "@/lib/auth";
import { resolveSession } from "@/lib/access-accounts";
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { Module } from "@/lib/modules";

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

export function scopedBrands(session: Awaited<ReturnType<typeof requireIdentity>>, module: Exclude<Module, "billing">) {
  return session.admin ? null : session.kind === "personal" && session.modules.includes(module)
    ? session.brandIds
    : [];
}

export async function requireBrandScope(module: Exclude<Module, "billing">) {
  const brands = scopedBrands(await requireIdentity(), module);
  if (brands?.length === 0) notFound();
  return brands ? { in: brands } : undefined;
}
