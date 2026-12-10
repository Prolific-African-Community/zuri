"use server";

import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  authConfigured,
  checkPassword,
  createSessionToken,
  legacyEnabled,
} from "@/lib/auth";
import { emailAccessCode, normalizeEmail, redeemAccessCode, sendAccessCode, validEmail } from "@/lib/access-accounts";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export type LoginState = { error: string; email?: string; notice?: string };

export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  if (!authConfigured()) {
    return { error: "L’authentification est indisponible." };
  }

  const mode = formData.get("mode");
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  let account: NonNullable<Awaited<ReturnType<typeof redeemAccessCode>>> | undefined;
  if (mode === "shared") {
    if (!legacyEnabled() || !(await checkPassword(String(formData.get("password") ?? ""))))
      return { error: "Mot de passe incorrect." };
  } else {
    if (!validEmail(email)) return { error: "Adresse e-mail invalide." };
    if (mode === "request") {
      try {
        await sendAccessCode(email, emailAccessCode);
      } catch {
        console.error("Zuri sign-in email could not be sent.");
      }
      return { email, error: "", notice: "Si votre compte est autorisé, vous recevrez un code par e-mail." };
    }
    account = (await redeemAccessCode(email, String(formData.get("code") ?? "").trim())) ?? undefined;
    if (!account) return { email, error: "Code invalide, expiré ou déjà utilisé." };
  }

  const store = await cookies();
  store.set(SESSION_COOKIE, await createSessionToken(account), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });

  const raw = String(formData.get("from") ?? "");
  // Only ever follow an in-app path, never an attacker-supplied absolute URL.
  const destination = account && !account.admin
    ? "/dashboard/billing"
    : /^\/dashboard(?:\/[a-zA-Z0-9_/-]*)?$/.test(raw) ? raw : "/dashboard";
  redirect(destination);
}

export async function logout() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect("/login");
}
