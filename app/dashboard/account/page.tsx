import { ChangePasswordForm } from "@/components/login-form";
import { Page, PageHeader, Panel, Section } from "@/components/ui/layout";
import { requireIdentity } from "@/lib/session";
import { notFound } from "next/navigation";

export default async function AccountPage() {
  const session = await requireIdentity();
  if (session.kind !== "personal") notFound();
  return <Page width="narrow">
    <PageHeader title="Mon compte" />
    <Section title="Changer le mot de passe">
      <Panel><ChangePasswordForm /></Panel>
    </Section>
  </Page>;
}
