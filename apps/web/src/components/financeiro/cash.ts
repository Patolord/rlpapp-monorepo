import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { parseOptionalCents } from "@/components/engenharia/medicoes/medicao-billing-dialog";

export type CashForecast = FunctionReturnType<typeof api.cashflow.forecast>;
export type CashWeek = CashForecast["weeks"][number];
export type CashMovement = CashForecast["movements"][number];
export type CashReviewItem = CashForecast["review"][number];
export type CashEntry = FunctionReturnType<typeof api.cashflow.listEntries>[number];
export type PaymentSource = FunctionArgs<typeof api.cashflow.getPlan>["source"];

/** A OC ou o contrato de onde o valor vem; null quando não se paga por parcelas. */
export function paymentSourceOf(item: {
  kind: CashReviewItem["kind"];
  sourceId: string | null;
}): PaymentSource | null {
  if (item.sourceId === null) return null;
  if (item.kind === "purchase_order") {
    return { kind: "purchase_order", id: item.sourceId as Id<"purchaseOrders"> };
  }
  if (item.kind === "contract") return { kind: "contract", id: item.sourceId as Id<"contracts"> };
  return null;
}

/** Saldo do banco: aceita negativo (cheque especial), ao contrário dos outros valores. */
export function parseBalanceCents(text: string): number | null {
  const negative = /^\s*[-−]/.test(text);
  const cents = parseOptionalCents(negative ? text.replace(/[-−]/, "") : text);
  if (cents === null || cents === "invalid") return null;
  return negative ? -cents : cents;
}

/** "3,5" → 3.5; vazio é "não informado"; o resto é erro. */
export function parsePercent(text: string): number | null | "invalid" {
  const clean = text.trim().replace(/%$/, "").trim();
  if (!clean) return null;
  return /^\d{1,3}([.,]\d{1,2})?$/.test(clean) ? Number(clean.replace(",", ".")) : "invalid";
}

/** As maiores saídas que pesam até o pior dia da semana. */
export function heaviestOutflows(
  movements: readonly CashMovement[],
  week: Pick<CashWeek, "start" | "lowDay">,
  count = 3
): CashMovement[] {
  return movements
    .filter(
      ({ direction, day }) => direction === "out" && day >= week.start && day <= week.lowDay
    )
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, count);
}
