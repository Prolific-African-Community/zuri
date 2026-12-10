import { requireValue } from "./domain";

export type BillingScope = {
  id: string;
  companyIds: string[] | null;
  brandIds: string[] | null;
};

export function billingScope(value: string | BillingScope): BillingScope {
  return typeof value === "string" ? { id: value, companyIds: null, brandIds: null } : value;
}

export function companyWhere(scope: BillingScope) {
  return { workspaceId: scope.id, ...(scope.companyIds && { id: { in: scope.companyIds } }) };
}

export function brandWhere(scope: BillingScope) {
  return { workspaceId: scope.id, ...(scope.brandIds && { id: { in: scope.brandIds } }) };
}

export function documentWhere(scope: BillingScope) {
  return {
    workspaceId: scope.id,
    ...(scope.companyIds && { companyId: { in: scope.companyIds } }),
    ...(scope.brandIds && { brandId: { in: scope.brandIds } }),
  };
}

export function customerWhere(scope: BillingScope) {
  return {
    workspaceId: scope.id,
    ...(scope.companyIds && { companyId: { in: scope.companyIds } }),
    ...(scope.brandIds && { brandId: { in: scope.brandIds } }),
  };
}

export function checkCompany(scope: BillingScope, id?: string) {
  requireValue(!scope.companyIds || (id && scope.companyIds.includes(id)), "Société inaccessible.");
}

export function checkBrand(scope: BillingScope, id: string) {
  requireValue(!scope.brandIds || scope.brandIds.includes(id), "Marque inaccessible.");
}
