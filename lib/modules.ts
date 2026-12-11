export const moduleLabels = {
  marketing: "Marketing",
  sales: "Sales",
  billing: "Facturation",
} as const;

export type Module = keyof typeof moduleLabels;
