import { LoginForm } from "@/components/login-form";
import { ZuriMark } from "@/components/zuri-logo";
import { authConfigured, legacyEnabled } from "@/lib/auth";

export const metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: PageProps<"/login">) {
  const params = await searchParams;
  const raw = params.from;
  const from = Array.isArray(raw) ? raw[0] : raw;
  const configError = !authConfigured();
  const flow = params.flow === "reset" || params.flow === "invitation" || params.flow === "password"
    ? params.flow : "login";
  const title = { login: "Connexion à Zuri", reset: "Mot de passe oublié", invitation: "Première connexion", password: "Définir mon mot de passe" }[flow];

  return (
    <main className="flex min-h-svh items-center justify-center bg-canvas px-6 py-12">
      <div className="w-full max-w-sm animate-rise">
        <ZuriMark size={32} priority />
        <h1 className="type-page-title mt-6">{title}</h1>

        <div className="mt-8">
          <LoginForm from={from} configError={configError} shared={legacyEnabled()} flow={flow} />
        </div>
      </div>
    </main>
  );
}
