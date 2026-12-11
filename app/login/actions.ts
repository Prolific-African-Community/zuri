"use server";

import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  authConfigured,
  checkPassword,
  createSessionToken,
  legacyEnabled,
} from "@/lib/auth";
import { changePersonalPassword, completePassword, emailAccessCode, normalizeEmail, redeemAccessCode, sendAccessCode, signInWithPassword, validEmail } from "@/lib/access-accounts";
import { cookies } from "next/headers";
import { validPassword } from "@/lib/passwords";
import { requireIdentity } from "@/lib/session";
import { redirect } from "next/navigation";

export type LoginState = { error: string; email?: string; notice?: string };

const grantCookie = "zuri_password_grant";
const cookieOptions = {
  httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/",
};
type Account = NonNullable<Awaited<ReturnType<typeof signInWithPassword>>>;

async function startSession(account?: Account) {
  const store = await cookies();
  store.delete(grantCookie);
  store.set(SESSION_COOKIE, await createSessionToken(account), {
    ...cookieOptions, maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

function newPassword(form: FormData) {
  const password = String(form.get("password") ?? "");
  return validPassword(password) && password === form.get("confirmation") ? password : null;
}

export async function login(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  if (!authConfigured()) return { error: "L’authentification est indisponible." };

  const mode = formData.get("mode");
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const password = String(formData.get("password") ?? "");
  let account: Account | undefined;
  if (mode === "shared") {
    if (!legacyEnabled() || password.length > 256 || !(await checkPassword(password)))
      return { error: "Mot de passe incorrect." };
  } else if (mode === "complete") {
    const next = newPassword(formData);
    if (!next) return { error: "Utilisez 15 à 256 caractères et confirmez le même mot de passe." };
    const grant = (await cookies()).get(grantCookie)?.value ?? "";
    account = (await completePassword(grant, next)) ?? undefined;
    if (!account) return { error: "Session expirée. Demandez un nouveau code." };
  } else {
    if (!validEmail(email)) return { error: "Adresse e-mail invalide." };
    if (mode === "request" || mode === "reset") {
      const purpose = mode === "reset" ? "reset" : "setup";
      try {
        await sendAccessCode(email, (recipient, code) => emailAccessCode(recipient, code, purpose), purpose);
      } catch {
        console.error("Zuri access email could not be sent.");
      }
      return { email, error: "", notice: "Si votre compte est éligible, vous recevrez un code par e-mail." };
    }
    if (mode === "redeem") {
      const grant = await redeemAccessCode(email, String(formData.get("code") ?? "").trim());
      if (!grant) return { email, error: "Code invalide, expiré ou déjà utilisé." };
      (await cookies()).set(grantCookie, grant, { ...cookieOptions, maxAge: 600 });
      redirect("/login?flow=password");
    }
    if (mode !== "password") return { error: "Mode de connexion invalide." };
    account = (await signInWithPassword(email, password)) ?? undefined;
    if (!account) return { email, error: "Connexion refusée. Vérifiez vos identifiants ou réessayez plus tard." };
  }

  await startSession(account);
  const raw = String(formData.get("from") ?? "");
  redirect(account && !account.admin ? "/dashboard"
    : /^\/dashboard(?:\/[a-zA-Z0-9_/-]*)?$/.test(raw) ? raw : "/dashboard");
}

export async function changePassword(_state: LoginState, form: FormData): Promise<LoginState> {
  const session = await requireIdentity();
  if (session.kind !== "personal") return { error: "Connectez-vous avec votre compte personnel." };
  const password = newPassword(form);
  if (!password) return { error: "Utilisez 15 à 256 caractères et confirmez le même mot de passe." };
  const account = await changePersonalPassword(session.id, String(form.get("current") ?? ""), password);
  if (!account) return { error: "Mot de passe actuel incorrect ou compte temporairement bloqué." };
  await startSession(account);
  return { error: "", notice: "Mot de passe modifié. Les autres sessions ont été révoquées." };
}

export async function logout() {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  store.delete(grantCookie);
  redirect("/login");
}
