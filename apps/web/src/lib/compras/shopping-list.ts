import type { api } from "@rlpapp/backend/convex/_generated/api";
import {
  DISCIPLINES,
  DISCIPLINE_LABELS,
  disciplineOf,
  type Discipline,
} from "@rlpapp/shared/compras/disciplines";
import type { FunctionArgs, FunctionReturnType } from "convex/server";

import { centsToAmountInput, type PurchaseOrderFormValues } from "./purchase-order-form";

export type ShoppingItem = FunctionReturnType<
  typeof api.purchaseOrders.shoppingList
>["items"][number];
export type OrderLines = NonNullable<FunctionArgs<typeof api.purchaseOrders.create>["lines"]>;

export type ShoppingGroup = {
  discipline: Discipline | null;
  label: string;
  items: ShoppingItem[];
};

export function remainingQuantity(item: ShoppingItem): number {
  return Math.max(0, Math.round((item.plannedQuantity - item.orderedQuantity) * 10_000) / 10_000);
}

/** Custo orçado de parte do item; null quando o orçamento não tem preço de material. */
export function estimatedCents(item: ShoppingItem, quantity: number): number | null {
  if (item.plannedCents === 0 || item.plannedQuantity === 0) return null;
  return Math.round((item.plannedCents * quantity) / item.plannedQuantity);
}

/** Por disciplina, na ordem da lista fixa; aba que não é de nenhuma vai no fim. */
export function groupShoppingItems(items: readonly ShoppingItem[]): ShoppingGroup[] {
  const groups = [...DISCIPLINES, null].map((discipline) => ({
    discipline,
    label: discipline ? DISCIPLINE_LABELS[discipline] : "Sem disciplina",
    items: items.filter((item) => disciplineOf(item.sheet) === discipline),
  }));
  return groups.filter((group) => group.items.length > 0);
}

/** "2,5" → 2.5; null para o que não é quantidade maior que zero. */
export function parseQuantity(value: string): number | null {
  const text = value.trim();
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,4})?$/.test(text)) return null;
  const quantity = Number(text.replace(/\./g, "").replace(",", "."));
  return quantity > 0 ? quantity : null;
}

export const quantityInput = (quantity: number) =>
  quantity.toLocaleString("pt-BR", { maximumFractionDigits: 4, useGrouping: false });

export type OrderDraft = {
  lines: OrderLines;
  values: Pick<PurchaseOrderFormValues, "discipline" | "description" | "amount">;
};

/**
 * A OC que compra os itens escolhidos: a disciplina, se for uma só, e o valor
 * orçado como ponto de partida (vazio se algum item não tem preço).
 */
export function draftOrder(
  chosen: readonly { item: ShoppingItem; quantity: number }[]
): OrderDraft {
  const disciplines = new Set(chosen.map(({ item }) => disciplineOf(item.sheet)));
  const [discipline] = disciplines;
  const estimates = chosen.map(({ item, quantity }) => estimatedCents(item, quantity));
  const total = estimates.includes(null)
    ? null
    : estimates.reduce<number>((sum, cents) => sum + cents!, 0);
  const names = [...new Set(chosen.map(({ item }) => item.description))];
  const description =
    names.length > 3 ? `${names.slice(0, 3).join(", ")} e mais ${names.length - 3}` : names.join(", ");
  return {
    lines: chosen.map(({ item, quantity }) => ({
      sheet: item.sheet,
      description: item.description,
      unit: item.unit ?? undefined,
      materialId: item.materialId ?? undefined,
      quantity,
    })),
    values: {
      discipline: disciplines.size === 1 && discipline ? DISCIPLINE_LABELS[discipline] : "",
      description: description.slice(0, 300),
      amount: total ? centsToAmountInput(total) : "",
    },
  };
}
