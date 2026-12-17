import { searchKey } from "@/lib/mapa/obra-pins";

/** Uma obra do seletor da OC nova (`purchaseOrders.projectOptions`). */
export type PurchaseOrderProjectOption = {
  name: string;
  legacyNumber: number | null;
  customerName: string | null;
};

/** "1779 · Edifício Alfa", ou só o nome da obra sem número. */
export function purchaseOrderProjectLabel(option: PurchaseOrderProjectOption): string {
  return option.legacyNumber === null ? option.name : `${option.legacyNumber} · ${option.name}`;
}

/**
 * A obra passa pela busca? Cada palavra digitada precisa aparecer no número,
 * no nome ou no cliente, sem diferença de acento ou maiúscula.
 */
export function matchesPurchaseOrderProject(
  option: PurchaseOrderProjectOption,
  query: string
): boolean {
  const terms = searchKey(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const haystack = searchKey(
    [option.legacyNumber ?? "", option.name, option.customerName ?? ""].join(" ")
  );
  return terms.every((term) => haystack.includes(term));
}
