"use client";

import { login, type LoginState } from "@/app/login/actions";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { useActionState } from "react";

const initialState: LoginState = { error: "" };

export function LoginForm({
  from,
  configError,
  shared,
}: {
  from?: string;
  configError: boolean;
  shared: boolean;
}) {
  const [state, formAction, pending] = useActionState(login, initialState);
  const [legacy, legacyAction, legacyPending] = useActionState(login, initialState);

  return (
    <div className="grid gap-7">
    <form action={formAction} className="grid gap-4">
      {from ? <input type="hidden" name="from" value={from} /> : null}
      <Field label="Adresse e-mail" name="email" type="email" required autoComplete="email" defaultValue={state.email} />
      <Field label="Code reçu par e-mail" name="code" autoComplete="one-time-code" maxLength={32} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="mode" value="redeem" disabled={pending || configError}>Se connecter</Button>
        <Button type="submit" name="mode" value="request" variant="secondary" disabled={pending || configError}>Recevoir un code</Button>
      </div>
      <p className="type-meta" aria-live="polite">
        {configError ? "L’authentification est indisponible." : state.error || state.notice}
      </p>
    </form>
    {shared && (
      <details className="border-t border-line pt-4">
        <summary className="type-meta cursor-pointer">Accès administrateur historique</summary>
        <form action={legacyAction} className="mt-4 grid gap-4">
          <input type="hidden" name="mode" value="shared" />
          {from && <input type="hidden" name="from" value={from} />}
          <Field label="Mot de passe partagé" name="password" type="password" required autoComplete="current-password" />
          <Button type="submit" variant="secondary" disabled={legacyPending || configError}>Se connecter</Button>
          <p className="type-meta" aria-live="polite">{legacy.error}</p>
        </form>
      </details>
    )}
    </div>
  );
}
