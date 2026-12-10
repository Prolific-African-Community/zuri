import { getPrisma } from "@/lib/prisma";
import { BILLING_MODULE, normalizeEmail, validEmail } from "@/lib/access-accounts";
import { parseCompany, requireValue } from "@/lib/billing/domain";

export async function provisionBillingCompany(name: string, address: string, country: string, vatStatus: string, vatNumber: string) {
  requireValue(name && name.length <= 160, "Raison sociale obligatoire (160 caractères maximum).");
  return getPrisma().$transaction(async (tx) => {
    const workspace = await tx.workspace.create({ data: { name } });
    const company = await tx.billingCompany.create({
      data: {
        workspaceId: workspace.id,
        name,
        profile: parseCompany({
          name, address, country, vatStatus, vatNumber,
          rcs: "", permit: "", contact: "", email: "", phone: "",
          website: "", iban: "", bic: "", bank: "", paymentTerms: "", logo: "",
        }),
      },
    });
    const brand = await tx.brand.create({
      data: { workspaceId: workspace.id, name, slug: "facturation" },
    });
    return { company, brand, workspace };
  });
}

export async function saveAccessUser(form: FormData) {
  const id = String(form.get("id") ?? "");
  const email = normalizeEmail(String(form.get("email") ?? ""));
  const adminEmail = normalizeEmail(process.env.AUTH_PRIMARY_ADMIN_EMAIL ?? "");
  const admin = Boolean(adminEmail && email === adminEmail);
  requireValue(id || validEmail(email), "Adresse e-mail invalide.");
  const companyIds = [...new Set(form.getAll("company").map(String))];
  const brandIds = [...new Set(form.getAll("brand").map(String))];
  const modules = form.get("billing") === "on" ? [BILLING_MODULE] : [];
  const until = String(form.get("expires") ?? "");
  const expiresAt = until ? new Date(`${until}T23:59:59.999Z`) : null;
  requireValue(!expiresAt || (/^\d{4}-\d{2}-\d{2}$/.test(until) &&
    Number.isFinite(+expiresAt) && expiresAt.toISOString().slice(0, 10) === until), "Date de fin invalide.");
  const db = getPrisma();
  const [companies, brands] = await Promise.all([
    db.billingCompany.count({ where: { id: { in: companyIds } } }),
    db.brand.count({ where: { id: { in: brandIds } } }),
  ]);
  requireValue(companies === companyIds.length && brands === brandIds.length, "Société ou marque inconnue.");
  const data = { companyIds, brandIds, modules, expiresAt };
  if (!id) {
    return db.accessUser.create({
      data: { email, admin, ...(admin ? {} : data) },
      select: { id: true, email: true },
    });
  }
  const updated = await db.accessUser.updateMany({
    where: { id, admin: false },
    data: { ...data, sessionVersion: { increment: 1 }, challengeHash: null, challengeUntil: null, challengeSentAt: null },
  });
  requireValue(updated.count === 1, "Compte introuvable ou protégé.");
  return null;
}

export async function setAccessDisabled(id: string, disabled: boolean) {
  const result = await getPrisma().accessUser.updateMany({
    where: { id, admin: false },
    data: {
      disabledAt: disabled ? new Date() : null,
      sessionVersion: { increment: 1 },
      challengeHash: null,
      challengeUntil: null,
      challengeSentAt: null,
    },
  });
  requireValue(result.count === 1, "Compte introuvable ou protégé.");
}
