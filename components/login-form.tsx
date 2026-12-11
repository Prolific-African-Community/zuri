"use client";

import { changePassword, login, type LoginState } from "@/app/login/actions";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import Link from "next/link";
import { useActionState } from "react";

const initialState: LoginState = { error: "" };
const link = "text-sm text-accent-ink hover:underline";

export function PasswordFields() {
  return <>
    <Field label="Nouveau mot de passe" name="password" type="password" required minLength={15} maxLength={256} autoComplete="new-password" />
    <Field label="Confirmer le mot de passe" name="confirmation" type="password" required minLength={15} maxLength={256} autoComplete="new-password" />
  </>;
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState(changePassword, initialState);
  return (
    <form action={action} className="grid gap-4">
      <Field label="Mot de passe actuel" name="current" type="password" required maxLength={256} autoComplete="current-password" />
      <PasswordFields />
      <Button disabled={pending}>Enregistrer le mot de passe</Button>
      <p className="type-meta" aria-live="polite">{state.error || state.notice}</p>
    </form>
  );
}

export function LoginForm({ from, configError, shared, flow }: {
  from?: string;
  configError: boolean;
  shared: boolean;
  flow: "reset" | "invitation" | "password" | "login";
}) {
  const [state, action, pending] = useActionState(login, initialState);
  const [legacy, legacyAction, legacyPending] = useActionState(login, initialState);
  const emailFlow = flow === "invitation" || flow === "reset";
  return (
    <div className="grid gap-6">
      <form action={action} className="grid gap-4">
        {from && <input type="hidden" name="from" value={from} />}
        {flow !== "password" && <Field label="Adresse e-mail" name="email" type="email" required autoComplete="username" defaultValue={state.email} />}
        {flow === "login" && <>
          <Field label="Mot de passe" name="password" type="password" required maxLength={256} autoComplete="current-password" />
          <Button name="mode" value="password" disabled={pending || configError}>Se connecter</Button>
        </>}
        {emailFlow && <>
          <Field label="Code reçu par e-mail" name="code" autoComplete="one-time-code" maxLength={32} />
          <Button name="mode" value="redeem" disabled={pending || configError}>Vérifier le code</Button>
          <Button name="mode" value={flow === "reset" ? "reset" : "request"} variant="secondary" disabled={pending || configError}>Recevoir un code</Button>
        </>}
        {flow === "password" && <>
          <PasswordFields />
          <Button name="mode" value="complete" disabled={pending || configError}>Enregistrer et se connecter</Button>
        </>}
        <p className="type-meta" aria-live="polite">
          {configError ? "L’authentification est indisponible." : state.error || state.notice}
        </p>
      </form>
      {flow === "login" ? <div className="flex flex-wrap gap-4">
        <Link className={link} href="/login?flow=reset">Mot de passe oublié ?</Link>
        <Link className={link} href="/login?flow=invitation">Première connexion</Link>
      </div> : <div className="flex flex-wrap gap-4">
        <Link className={link} href="/login">Retour à la connexion</Link>
        {flow === "password" && <>
          <Link className={link} href="/login?flow=invitation">Première connexion</Link>
          <Link className={link} href="/login?flow=reset">Mot de passe oublié ?</Link>
        </>}
      </div>}
      {shared && flow === "login" && (
        <details className="border-t border-line pt-4">
          <summary className="type-meta cursor-pointer">Accès administrateur historique</summary>
          <form action={legacyAction} className="mt-4 grid gap-4">
            <input type="hidden" name="mode" value="shared" />
            <Field label="Mot de passe partagé" name="password" type="password" required autoComplete="current-password" />
            <Button variant="secondary" disabled={legacyPending || configError}>Se connecter</Button>
            <p className="type-meta" aria-live="polite">{legacy.error}</p>
          </form>
        </details>
      )}
    </div>
  );
}
