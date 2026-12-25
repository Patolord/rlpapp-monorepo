import { addCashDays, cashDayOf, monthlyOccurrences } from "@rlpapp/shared/financeiro/cashflow";
import type { Doc, Id } from "../../_generated/dataModel";
import type { CashItem, CashWindow } from "./items";

/** O que sai por OC, por contrato de empreiteiro e pelos lançamentos do caixa. */

type Order = Doc<"purchaseOrders">;
type Plan = Doc<"cashPaymentPlans">;
type Origin = Pick<CashItem, "projectName" | "projectSlug">;

/**
 * As OCs que valem: enviadas para autorização em diante, sem as canceladas e
 * sem as que outra OC já substituiu.
 */
export function standingOrders(orders: readonly Order[]): Order[] {
  const standing = orders.filter(
    (order) => order.status !== "draft" && order.status !== "cancelled"
  );
  const replaced = new Set(standing.flatMap((order) => order.supersedesId ?? []));
  return standing.filter((order) => !replaced.has(order._id));
}

/** As parcelas do plano e o que ele ainda não cobre. */
function plannedItems(
  base: Omit<CashItem, "amountCents" | "dueOn" | "certainty">,
  plan: Plan,
  totalCents: number
): CashItem[] {
  const count = plan.installments.length;
  const items = plan.installments.map(
    (installment, index): CashItem => ({
      ...base,
      label: count > 1 ? `${base.label} (${index + 1}/${count})` : base.label,
      amountCents: installment.amountCents,
      dueOn: installment.dueOn,
      certainty: "dated",
      settledOn: installment.paidOn,
    })
  );
  const planned = plan.installments.reduce((total, { amountCents }) => total + amountCents, 0);
  if (planned < totalCents) {
    items.push({
      ...base,
      label: `${base.label}, sem parcela`,
      amountCents: totalCents - planned,
      dueOn: null,
      certainty: "estimated",
    });
  }
  return items;
}

export function orderItems(
  orders: readonly Order[],
  plans: ReadonlyMap<string, Plan>,
  payableDays: number,
  describe: (order: Order) => Origin & { supplierName: string }
): CashItem[] {
  return orders.flatMap((order) => {
    if (order.billing === "direct" || order.amountCents <= 0) return [];
    const { supplierName, ...origin } = describe(order);
    const base = {
      kind: "purchase_order" as const,
      sourceId: order._id,
      direction: "out" as const,
      label: `OC ${order.number} · ${supplierName}`,
      ...origin,
    };
    const plan = plans.get(order._id);
    if (plan && plan.installments.length > 0) return plannedItems(base, plan, order.amountCents);
    const from = order.deliveredAt ?? order.expectedDeliveryAt ?? order.issuedAt;
    return [
      {
        ...base,
        amountCents: order.amountCents,
        dueOn: addCashDays(cashDayOf(from), payableDays),
        certainty: "estimated" as const,
      },
    ];
  });
}

export function contractorItems(
  contracts: readonly Doc<"contracts">[],
  plans: ReadonlyMap<string, Plan>,
  describe: (contract: Doc<"contracts">) => Origin & { contractorName: string }
): CashItem[] {
  return contracts.flatMap((contract) => {
    if (contract.valueCents <= 0) return [];
    const { contractorName, ...origin } = describe(contract);
    const base = {
      kind: "contract" as const,
      sourceId: contract._id as Id<"contracts">,
      direction: "out" as const,
      label: `${contractorName} · ${contract.title}`,
      ...origin,
    };
    const plan = plans.get(contract._id);
    if (plan && plan.installments.length > 0) return plannedItems(base, plan, contract.valueCents);
    return [
      { ...base, amountCents: contract.valueCents, dueOn: null, certainty: "estimated" as const },
    ];
  });
}

export function entryItems(
  entries: readonly Doc<"cashEntries">[],
  window: CashWindow
): CashItem[] {
  return entries.flatMap((entry): CashItem[] => {
    const base = {
      kind: "entry" as const,
      sourceId: entry._id,
      direction: entry.direction,
      label: entry.description,
      projectName: null,
      projectSlug: null,
      amountCents: entry.amountCents,
      certainty: "dated" as const,
    };
    if (!entry.monthly) return [{ ...base, dueOn: entry.dueOn, settledOn: entry.settledOn }];
    return monthlyOccurrences(entry, window.knownThrough, window.end).map((dueOn) => ({
      ...base,
      dueOn,
      automatic: true,
    }));
  });
}
