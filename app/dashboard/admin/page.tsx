import { Button } from "@/components/ui/button";
import { Field, Select, TextArea } from "@/components/ui/field";
import { Page, PageHeader, Panel, Section } from "@/components/ui/layout";
import { moduleLabels } from "@/lib/modules";
import Link from "next/link";
import { getPrisma } from "@/lib/prisma";
import { requireSession } from "@/lib/session";
import { manageAccess } from "./actions";

export const metadata = { title: "Administration" };

export default async function AdminPage({ searchParams }: PageProps<"/dashboard/admin">) {
  await requireSession();
  const db = getPrisma();
  const [{ message, user: selectedId }, users, companies, brands] = await Promise.all([
    searchParams,
    db.accessUser.findMany({
      select: { id: true, email: true, admin: true, companyIds: true, brandIds: true, modules: true, activatedAt: true, passwordHash: true, disabledAt: true, expiresAt: true },
      orderBy: [{ admin: "desc" }, { email: "asc" }],
    }),
    db.billingCompany.findMany({ select: { id: true, name: true, workspace: { select: { name: true } } }, orderBy: { name: "asc" } }),
    db.brand.findMany({ select: { id: true, name: true, workspace: { select: { name: true } } }, orderBy: { name: "asc" } }),
  ]);
  const userForm = (user?: typeof users[number]) => (
    <form action={manageAccess} className="grid gap-4">
      {user ? <input type="hidden" name="id" value={user.id} /> :
        <Field label="Adresse e-mail" name="email" type="email" required maxLength={254} />}
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Modules</legend>
        {Object.entries(moduleLabels).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={key} defaultChecked={user?.modules.includes(key)} /> {label}
          </label>
        ))}
        <p className="type-meta">Marketing et Sales exigent une Brand attribuée. Certaines intégrations externes restent réservées au Super Admin.</p>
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
  const selected = users.find((user) => user.id === selectedId);
  return (
    <Page>
      <PageHeader title="Administration" description="Gérez les comptes personnels et leurs accès aux sociétés, aux Brands et aux modules." />
      {typeof message === "string" && <p role="status" className="mt-6 rounded-md bg-subtle p-4 text-sm">{message}</p>}
      <Section title="Utilisateurs">
        <ul className="divide-y divide-line">
          {users.map((user) => (
            <li key={user.id}>
              <Link href={`/dashboard/admin?user=${user.id}#utilisateur`} className="block rounded-md px-3 py-3 text-sm hover:bg-subtle" aria-current={selected?.id === user.id ? "page" : undefined}>
                <span className="break-all font-medium">{user.email}</span>
                <span className="type-meta ml-2">
                  {user.admin ? "Super Admin" : user.disabledAt ? "Désactivé" :
                    user.expiresAt && user.expiresAt <= new Date() ? "Expiré" : user.activatedAt ? "Actif" : "En attente d’activation"}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {!users.length && <p className="type-meta">Aucun compte individuel.</p>}
      </Section>
      {selected && <div id="utilisateur" className="mt-10 scroll-mt-20">
        <Panel className="grid gap-5">
          <h2 className="type-section-title break-all">{selected.email}</h2>
          {selected.admin ? <p className="type-meta">Super Admin · accès complet</p> : userForm(selected)}
          <form action={manageAccess} className="flex flex-wrap gap-2">
            <input type="hidden" name="id" value={selected.id} />
            {!selected.disabledAt && !selected.passwordHash && <Button type="submit" name="command" value="invite" variant="secondary">{selected.activatedAt ? "Envoyer un code de configuration" : "Envoyer ou renvoyer l’invitation"}</Button>}
            {!selected.admin && <>
              <Button type="submit" name="command" value={selected.disabledAt ? "enable" : "disable"} variant="secondary">
                {selected.disabledAt ? "Réactiver le compte" : "Désactiver le compte"}
              </Button>
              {!selected.disabledAt && <Button type="submit" name="command" value="revoke" variant="secondary">Révoquer les sessions</Button>}
            </>}
          </form>
        </Panel>
      </div>}
      <Section title="Nouveau compte">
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
