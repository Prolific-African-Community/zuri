import { Button } from "@/components/ui/button";
import { Field, Select, TextArea } from "@/components/ui/field";
import { Page, PageHeader, Panel, Section } from "@/components/ui/layout";
import { BILLING_MODULE } from "@/lib/access-accounts";
import { getPrisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { manageAccess } from "./actions";

export const metadata = { title: "Administration" };

export default async function AdminPage({ searchParams }: PageProps<"/dashboard/admin">) {
  await requireSession();
  const db = getPrisma();
  const [{ message }, users, companies, brands] = await Promise.all([
    searchParams,
    db.accessUser.findMany({
      select: { id: true, email: true, admin: true, companyIds: true, brandIds: true, modules: true, activatedAt: true, disabledAt: true, expiresAt: true },
      orderBy: [{ admin: "desc" }, { email: "asc" }],
    }),
    db.billingCompany.findMany({ select: { id: true, name: true, workspace: { select: { name: true } } }, orderBy: { name: "asc" } }),
    db.brand.findMany({ select: { id: true, name: true, workspace: { select: { name: true } } }, orderBy: { name: "asc" } }),
  ]);
  const userForm = (user?: typeof users[number]) => (
    <form action={manageAccess} className="grid gap-4">
      {user ? <input type="hidden" name="id" value={user.id} /> :
        <Field label="Adresse e-mail" name="email" type="email" required maxLength={254} />}
      <Field label="Date de fin (facultative, fin de journée UTC)" name="expires" type="date" defaultValue={user?.expiresAt?.toISOString().slice(0, 10)} />
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Modules</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="billing" defaultChecked={user?.modules.includes(BILLING_MODULE)} /> Facturation
        </label>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="grid content-start gap-2">
          <legend className="mb-2 text-sm font-medium">Sociétés émettrices</legend>
          {companies.map((company) => (
            <label key={company.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="company" value={company.id} defaultChecked={user?.companyIds.includes(company.id)} />
              {company.name} <span className="text-ink-3">· {company.workspace.name}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="grid content-start gap-2">
          <legend className="mb-2 text-sm font-medium">Brands</legend>
          {brands.map((brand) => (
            <label key={brand.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="brand" value={brand.id} defaultChecked={user?.brandIds.includes(brand.id)} />
              {brand.name} <span className="text-ink-3">· {brand.workspace.name}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="command" value="save">{user ? "Enregistrer les accès" : "Créer le compte"}</Button>
      </div>
    </form>
  );
  return (
    <Page>
      <PageHeader title="Administration" description="Gérez les comptes personnels et leurs accès aux sociétés, aux Brands et à la facturation." />
      {typeof message === "string" && <p role="status" className="mt-6 rounded-md bg-subtle p-4 text-sm">{message}</p>}
      <Section title="Utilisateurs">
        <div className="grid gap-4">
          {users.map((user) => (
            <Panel key={user.id}>
              <details>
                <summary className="cursor-pointer break-all text-sm font-medium">
                  {user.email} · {user.admin ? "Administrateur principal" : user.disabledAt ? "Désactivé" :
                    user.expiresAt && user.expiresAt <= new Date() ? "Expiré" : user.activatedAt ? "Actif" : "En attente d’activation"}
                </summary>
                <div className="mt-5 grid gap-4">
                  {!user.admin && userForm(user)}
                  <form action={manageAccess} className="flex flex-wrap gap-2">
                    <input type="hidden" name="id" value={user.id} />
                    {!user.disabledAt && <Button type="submit" name="command" value="invite" variant="secondary">Envoyer un code par e-mail</Button>}
                    {!user.admin && <Button type="submit" name="command" value={user.disabledAt ? "enable" : "disable"} variant="secondary">
                      {user.disabledAt ? "Réactiver" : "Révoquer"}
                    </Button>}
                  </form>
                </div>
              </details>
            </Panel>
          ))}
          {!users.length && <p className="type-meta">Aucun compte individuel.</p>}
        </div>
      </Section>
      <Section title="Nouveau compte">
        <p className="type-meta mb-4">Un document requiert une société et une Brand autorisées dans le même espace. Après la création du compte, envoyez le code depuis sa fiche.</p>
        <Panel>{userForm()}</Panel>
      </Section>
      <Section title="Nouvelle société">
        <p className="type-meta mb-4">Un espace et une Brand de facturation sont créés pour la société. Vous pouvez ensuite les attribuer à un utilisateur.</p>
        <Panel>
          <form action={manageAccess} className="grid gap-4">
            <Field label="Raison sociale" name="name" required maxLength={160} />
            <TextArea label="Adresse" name="address" required rows={2} maxLength={1200} />
            <Field label="Pays" name="country" required defaultValue="Luxembourg" />
            <Select label="Régime TVA" name="vatStatus" required>
              <option value="NORMAL">Normal</option>
              <option value="EXEMPT">Franchise</option>
            </Select>
            <Field label="Numéro TVA" name="vatNumber" />
            <div><Button type="submit" name="command" value="company">Créer la société</Button></div>
          </form>
        </Panel>
      </Section>
    </Page>
  );
}
