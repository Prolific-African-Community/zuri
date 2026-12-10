import { getPrisma } from "@/lib/prisma";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  calculate,
  canEdit,
  conversionDraft,
  nextStatus,
  parseCompany,
  parseDraft,
  parseParty,
  requireValue,
  validateTax,
  type Snapshot,
  BillingError,
} from "./domain";
import { renderPdf } from "./pdf";
import { billingScope, brandWhere, checkBrand, checkCompany, companyWhere, documentWhere, type BillingScope } from "./scope";

type Tx = Prisma.TransactionClient;
const json = (v: unknown) =>
  JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
export async function transaction<T>(fn: (tx: Tx) => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getPrisma().$transaction(fn, {
        isolationLevel: "Serializable",
        timeout: 60000,
        maxWait: 10000,
      });
    } catch (e) {
      const meta =
        e instanceof Prisma.PrismaClientKnownRequestError
          ? (e.meta as
              | {
                  code?: string;
                  driverAdapterError?: { cause?: { originalCode?: string } };
                }
              | undefined)
          : undefined;
      const retryable =
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (e.code === "P2034" ||
          (e.code === "P2010" &&
            ["40001", "40P01"].includes(
              String(
                meta?.code ?? meta?.driverAdapterError?.cause?.originalCode,
              ),
            )));
      if (attempt < 12 && retryable) {
        await new Promise((resolve) => setTimeout(resolve, 10 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
}
async function documentLock(tx: Tx, id: string, scope: BillingScope) {
  const workspaceId = scope.id;
  await tx.$queryRaw`SELECT id FROM "BillingDocument" WHERE id=${id} AND "workspaceId"=${workspaceId} FOR UPDATE`;
  const doc = await tx.billingDocument.findFirst({
    where: { id, AND: documentWhere(scope) },
  });
  requireValue(doc, "Document introuvable.");
  return doc;
}
async function context(
  tx: Tx,
  scope: BillingScope,
  d: ReturnType<typeof parseDraft>,
) {
  const [company, brand] = await Promise.all([
    tx.billingCompany.findFirst({ where: { id: d.companyId, AND: companyWhere(scope) } }),
    tx.brand.findFirst({ where: { id: d.brandId, AND: brandWhere(scope) } }),
  ]);
  requireValue(
    company && brand,
    "Société ou marque inaccessible dans ce workspace.",
  );
  const profile = parseCompany(company.profile);
  validateTax(d, profile);
  return { company, brand, profile };
}
export async function saveDraft(
  access: string | BillingScope,
  input: unknown,
  id?: string,
  revision?: number,
) {
  const scope = billingScope(access);
  const workspaceId = scope.id;
  const d = parseDraft(input);
  return transaction(async (tx) => {
    const { company } = await context(tx, scope, d);
    if (id) {
      const old = await documentLock(tx, id, scope);
      requireValue(
        canEdit(old.type, old.status),
        "Cette facture émise est verrouillée.",
      );
      requireValue(
        old.revision === revision,
        "Ce document a changé. Rechargez la page.",
      );
      requireValue(
        old.type === d.type,
        "Le type d’un document existant ne peut pas changer.",
      );
      requireValue(
        !old.number || old.companyId === company.id,
        "Un document numéroté ne peut pas changer de société.",
      );
      return tx.billingDocument.update({
        where: { id },
        data: {
          brandId: d.brandId,
          companyId: d.companyId,
          issueDate: d.issueDate,
          customerName: d.customer.name,
          payload: json(d),
          status: "DRAFT",
          snapshot: Prisma.DbNull,
          pdfBytes: null,
          issuedAt: null,
          revision: { increment: 1 },
        },
      });
    }
    return tx.billingDocument.create({
      data: {
        workspaceId,
        brandId: d.brandId,
        companyId: d.companyId,
        type: d.type,
        issueDate: d.issueDate,
        customerName: d.customer.name,
        payload: json(d),
      },
    });
  });
}
export async function issueDocument(
  access: string | BillingScope,
  id: string,
  revision: number,
) {
  const scope = billingScope(access);
  return transaction(async (tx) => {
    const doc = await documentLock(tx, id, scope);
    requireValue(
      doc.status === "DRAFT" && doc.revision === revision,
      "Document déjà émis ou modifié. Rechargez la page.",
    );
    const d = parseDraft({ ...parseDraft(doc.payload), brandId: doc.brandId, companyId: doc.companyId });
    await tx.$queryRaw`SELECT id FROM "BillingCompany" WHERE id=${d.companyId} AND "workspaceId"=${scope.id} FOR UPDATE`;
    const { company, brand, profile } = await context(tx, scope, d);
    const last = await tx.billingDocument.findFirst({
      where: { companyId: company.id, type: d.type, issuedAt: { not: null } },
      orderBy: { issueDate: "desc" },
    });
    requireValue(
      !last || d.issueDate >= last.issueDate,
      "La date d’émission précède le dernier document émis dans cette série.",
    );
    const counter = d.type === "INVOICE" ? "nextInvoice" : "nextQuote";
    const number =
      doc.number ??
      `${company.prefix}-${d.type === "QUOTE" ? "DEV-" : ""}${String(company[counter]).padStart(6, "0")}`;
    const snapshot: Snapshot = {
      version: 1,
      document: d,
      company: profile,
      brand: { name: brand.name, website: brand.websiteUrl ?? "" },
      number,
      totals: calculate(d.lines, d.vatMode),
    };
    const bytes = await renderPdf(snapshot);
    if (!doc.number)
      await tx.billingCompany.update({
        where: { id: company.id },
        data: { [counter]: { increment: 1 } },
      });
    return tx.billingDocument.update({
      where: { id },
      data: {
        number,
        snapshot: json(snapshot),
        pdfBytes: bytes,
        issuedAt: new Date(),
        status: d.type === "INVOICE" ? "ISSUED" : "SENT",
        revision: { increment: 1 },
      },
    });
  });
}
export async function copyDocument(
  access: string | BillingScope,
  id: string,
  convert: boolean,
) {
  const scope = billingScope(access);
  const workspaceId = scope.id;
  return transaction(async (tx) => {
    const source = await documentLock(tx, id, scope);
    if (convert) {
      requireValue(
        source.type === "QUOTE" && source.status === "ACCEPTED",
        "Seul un devis accepté peut être converti.",
      );
      const existing = await tx.billingDocument.findFirst({
        where: { sourceQuoteId: id, AND: documentWhere(scope) },
      });
      if (existing) return existing;
    }
    const draft = parseDraft({ ...parseDraft(source.payload), brandId: source.brandId, companyId: source.companyId });
    const d = convert ? conversionDraft(draft) : draft;
    await context(tx, scope, d);
    // A write on the locked quote forces concurrent Serializable snapshots to
    // retry, so the second conversion observes and returns the first invoice.
    if (convert)
      await tx.billingDocument.update({
        where: { id },
        data: { revision: { increment: 1 } },
      });
    return tx.billingDocument.create({
      data: {
        workspaceId,
        brandId: d.brandId,
        companyId: d.companyId,
        type: d.type,
        issueDate: d.issueDate,
        customerName: d.customer.name,
        payload: json(d),
        sourceQuoteId: convert ? id : null,
      },
    });
  });
}
export async function changeStatus(
  access: string | BillingScope,
  id: string,
  target: string,
  revision: number,
) {
  const scope = billingScope(access);
  return transaction(async (tx) => {
    const doc = await documentLock(tx, id, scope);
    requireValue(
      doc.revision === revision,
      "Le document a changé. Rechargez la page.",
    );
    return tx.billingDocument.update({
      where: { id },
      data: {
        status: nextStatus(doc.type, doc.status, target),
        revision: { increment: 1 },
      },
    });
  });
}
export async function previewDocument(access: string | BillingScope, id: string) {
  const scope = billingScope(access);
  const db = getPrisma();
  const doc = await db.billingDocument.findFirst({
    where: { id, AND: documentWhere(scope) },
  });
  requireValue(doc, "Document introuvable.");
  if (doc.pdfBytes && doc.status !== "DRAFT") return Buffer.from(doc.pdfBytes);
  const d = parseDraft({ ...parseDraft(doc.payload), brandId: doc.brandId, companyId: doc.companyId });
  const { profile, brand, company } = await context(db, scope, d);
  return renderPdf(
    {
      version: 1,
      document: d,
      company: profile,
      brand: { name: brand.name, website: brand.websiteUrl ?? "" },
      // Preview only: do not reserve or increment the company's sequence.
      number:
        doc.number ??
        `${company.prefix}-${d.type === "QUOTE" ? "DEV-" : ""}${String(d.type === "INVOICE" ? company.nextInvoice : company.nextQuote).padStart(6, "0")}`,
      totals: calculate(d.lines, d.vatMode),
    },
    true,
  );
}
function validateExistingCompany(
  old: {
    revision: number;
    prefix: string;
    nextInvoice: number;
    nextQuote: number;
  } | null,
  prefix: string,
  revision?: number,
) {
  requireValue(old, "Société inaccessible.");
  requireValue(old.revision === revision, "Profil modifié. Rechargez la page.");
  requireValue(
    old.prefix === prefix || (old.nextInvoice === 1 && old.nextQuote === 1),
    "Le préfixe est verrouillé après la première émission.",
  );
}
export async function validateCompanyWrite(
  access: string | BillingScope,
  input: unknown,
  prefix: string,
  id?: string,
  revision?: number,
) {
  const scope = billingScope(access);
  checkCompany(scope, id);
  const profile = parseCompany(input);
  requireValue(
    /^[A-Z0-9]{1,12}$/.test(prefix),
    "Préfixe : 1 à 12 lettres majuscules ou chiffres.",
  );
  if (id)
    validateExistingCompany(
      await getPrisma().billingCompany.findFirst({
        where: { id, AND: companyWhere(scope) },
      }),
      prefix,
      revision,
    );
  return profile;
}
export async function saveCompany(
  access: string | BillingScope,
  input: unknown,
  prefix: string,
  id?: string,
  revision?: number,
) {
  const scope = billingScope(access);
  checkCompany(scope, id);
  const profile = parseCompany(input);
  requireValue(
    /^[A-Z0-9]{1,12}$/.test(prefix),
    "Préfixe : 1 à 12 lettres majuscules ou chiffres.",
  );
  return transaction(async (tx) => {
    if (id) {
      await tx.$queryRaw`SELECT id FROM "BillingCompany" WHERE id=${id} AND "workspaceId"=${scope.id} FOR UPDATE`;
      const old = await tx.billingCompany.findFirst({
        where: { id, AND: companyWhere(scope) },
      });
      validateExistingCompany(old, prefix, revision);
      return tx.billingCompany.update({
        where: { id },
        data: {
          name: profile.name,
          profile: json(profile),
          prefix,
          revision: { increment: 1 },
        },
      });
    }
    return tx.billingCompany.create({
      data: { workspaceId: scope.id, name: profile.name, profile: json(profile), prefix },
    });
  });
}
export async function saveCustomer(scope: BillingScope, input: unknown, companyId: string, brandId: string) {
  checkCompany(scope, companyId);
  checkBrand(scope, brandId);
  const details = parseParty(input);
  const db = getPrisma();
  const [company, brand] = await Promise.all([
    db.billingCompany.findFirst({ where: { id: companyId, AND: companyWhere(scope) }, select: { id: true } }),
    db.brand.findFirst({ where: { id: brandId, AND: brandWhere(scope) }, select: { id: true } }),
  ]);
  requireValue(company && brand, "Société ou marque inaccessible.");
  return db.billingCustomer.create({
    data: { workspaceId: scope.id, companyId, brandId, name: details.name, details },
  });
}

export function safeError(e: unknown) {
  return e instanceof BillingError
    ? e.message
    : "L’opération a échoué. Réessayez ou contactez l’administrateur.";
}
