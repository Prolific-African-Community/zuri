"use server";
import { allowedBillingWorkspaces, billingWorkspace, BILLING_WORKSPACE_COOKIE } from "@/lib/billing/access";
import { requireIdentity } from "@/lib/session";
import {
  saveDraft,
  issueDocument,
  copyDocument,
  changeStatus,
  safeError,
  saveCustomer,
} from "@/lib/billing/service";
import {
  parseCompany,
  type CompanyProfile,
} from "@/lib/billing/domain";
import { saveCompanyForm } from "@/lib/billing/company-logo";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export type Result = {
  id?: string;
  error?: string;
  message?: string;
  profile?: CompanyProfile;
};
export async function saveDocumentAction(
  input: unknown,
  id?: string,
  revision?: number,
): Promise<Result> {
  const w = await billingWorkspace();
  try {
    const d = await saveDraft(w, input, id, revision);
    revalidatePath("/dashboard/billing");
    return { id: d.id, message: "Brouillon enregistré." };
  } catch (e) {
    return { error: safeError(e) };
  }
}
export async function documentAction(
  id: string,
  action: string,
  revision: number,
): Promise<Result> {
  const w = await billingWorkspace();
  try {
    const d =
      action === "ISSUE"
        ? await issueDocument(w, id, revision)
        : action === "DUPLICATE" || action === "CONVERT"
          ? await copyDocument(w, id, action === "CONVERT")
          : await changeStatus(w, id, action, revision);
    revalidatePath("/dashboard/billing");
    return { id: d.id, message: "Document mis à jour." };
  } catch (e) {
    return { error: safeError(e) };
  }
}
export async function companyAction(form: FormData): Promise<Result> {
  const w = await billingWorkspace();
  try {
    const c = await saveCompanyForm(w, form);
    revalidatePath("/dashboard/billing");
    return {
      id: c.id,
      message: "Profil de facturation enregistré.",
      profile: parseCompany(c.profile),
    };
  } catch (e) {
    return { error: safeError(e) };
  }
}
export async function customerAction(input: unknown, companyId: string, brandId: string): Promise<Result> {
  const w = await billingWorkspace();
  try {
    const c = await saveCustomer(w, input, companyId, brandId);
    revalidatePath("/dashboard/billing");
    return { id: c.id, message: "Client enregistré." };
  } catch (e) {
    return { error: safeError(e) };
  }
}

export async function selectBillingWorkspace(form: FormData) {
  const session = await requireIdentity();
  const workspaces = await allowedBillingWorkspaces(session);
  const selected = workspaces.find((w) => w.id === form.get("workspace"));
  if (!selected) return;
  (await cookies()).set(BILLING_WORKSPACE_COOKIE, selected.id, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/",
  });
  redirect("/dashboard/billing");
}
