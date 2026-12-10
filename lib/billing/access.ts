import { getPrisma } from "@/lib/prisma";
import { requireIdentity } from "@/lib/session";
import { billingAllowed } from "@/lib/access-accounts";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { BillingError } from "./domain";
import type { BillingScope } from "./scope";

export const BILLING_WORKSPACE_COOKIE = "zuri_billing_workspace";

export async function allowedBillingWorkspaces(session: Awaited<ReturnType<typeof requireIdentity>>) {
  if (!billingAllowed(session)) notFound();
  return getPrisma().workspace.findMany({
    where: session.admin ? {} : {
      OR: [
        { billingCompanies: { some: { id: { in: session.companyIds } } } },
        { brands: { some: { id: { in: session.brandIds } } } },
      ],
    },
    select: { id: true, name: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

export async function billingWorkspace(): Promise<BillingScope & {
  name: string;
  workspaces: Awaited<ReturnType<typeof allowedBillingWorkspaces>>;
}> {
  const session = await requireIdentity();
  const workspaces = await allowedBillingWorkspaces(session);
  const selected = (await cookies()).get(BILLING_WORKSPACE_COOKIE)?.value;
  const choice = workspaces.find((w) => w.id === selected);
  const permissions = session.admin
    ? { companyIds: null, brandIds: null }
    : { companyIds: session.companyIds, brandIds: session.brandIds };
  if (choice) return { ...choice, ...permissions, workspaces };
  if (!session.admin) {
    if (!workspaces[0]) notFound();
    return { ...workspaces[0], ...permissions, workspaces };
  }
  const db = getPrisma();
  const configured = process.env.BILLING_WORKSPACE_ID?.trim();
  if (configured) {
    const workspace = await db.workspace.findUnique({
      where: { id: configured },
    });
    if (!workspace)
      throw new BillingError(
        "BILLING_WORKSPACE_ID ne correspond à aucun workspace.",
      );
    return { ...workspace, ...permissions, workspaces };
  }
  if (!workspaces[0])
    throw new BillingError(
      "Configurez BILLING_WORKSPACE_ID pour définir le workspace autorisé à facturer.",
    );
  return { ...workspaces[0], ...permissions, workspaces };
}
