"use server";

import { emailAccessCode, sendAccessCode } from "@/lib/access-accounts";
import { provisionBillingCompany, saveAccessUser, setAccessDisabled } from "@/lib/admin-access";
import { BillingError } from "@/lib/billing/domain";
import { getPrisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { redirect } from "next/navigation";

export async function manageAccess(form: FormData) {
  await requireSession();
  const command = form.get("command");
  const id = String(form.get("id") ?? "");
  const field = (name: string) => String(form.get(name) ?? "").trim();
  let message: string;
  let selected = id;
  try {
    switch (command) {
      case "company":
        await provisionBillingCompany(field("name"), field("address"), field("country"), field("vatStatus"), field("vatNumber"));
        message = "Société et marque de facturation créées.";
        break;
      case "save":
        selected = (await saveAccessUser(form))?.id ?? id;
        message = "Accès enregistré.";
        break;
      case "disable":
      case "enable":
        await setAccessDisabled(id, command === "disable");
        message = command === "disable" ? "Accès révoqué." : "Accès réactivé.";
        break;
      case "revoke":
        await setAccessDisabled(id);
        message = "Sessions révoquées. Le compte peut demander un nouveau code.";
        break;
      case "invite": {
        const user = await getPrisma().accessUser.findUnique({ where: { id }, select: { email: true } });
        if (!user || !(await sendAccessCode(user.email, emailAccessCode)))
          throw new BillingError("Compte indisponible ou code déjà envoyé dans la dernière minute.");
        message = "Code d’invitation envoyé.";
        break;
      }
      default:
        throw new BillingError("Action invalide.");
    }
  } catch (error) {
    const duplicate = error instanceof Error && "code" in error && error.code === "P2002";
    message = duplicate ? "Un compte utilise déjà cette adresse." : error instanceof BillingError
      ? error.message
      : "Opération indisponible. Vérifiez la configuration ou réessayez.";
  }
  const params = new URLSearchParams({ message });
  if (selected) params.set("user", selected);
  redirect(`/dashboard/admin?${params}${selected ? "#utilisateur" : ""}`);
}
