import { countedPurchaseOrders } from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

/** Teto de OCs lidas por obra, o mesmo do resumo de compras. */
const MAX_PROJECT_ORDERS = 2000;

/**
 * Material faturado pelo fornecedor direto ao cliente (OCs de faturamento
 * direto) que nenhuma medição já contou em `directBillingCents`. Faz parte do
 * contrato, mas a RLP não vai medi-lo: sai do saldo a medir.
 */
export async function directBilledOutsideMedicoes(
  ctx: QueryCtx,
  projectId: Id<"projects">,
  medicoes: readonly Doc<"medicoes">[]
): Promise<number> {
  const orders = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_projectId_and_issuedAt", (q) => q.eq("projectId", projectId))
    .take(MAX_PROJECT_ORDERS);
  const direct = countedPurchaseOrders(orders).filter((order) => order.billing === "direct");
  const billed = direct.reduce((total, order) => total + order.amountCents, 0);
  const measured = medicoes.reduce((total, m) => total + (m.directBillingCents ?? 0), 0);
  return Math.max(0, billed - measured);
}

/** O mesmo valor para a tela de medições de uma obra. */
export async function getProjectDirectBilling(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<number> {
  const medicoes = await ctx.db
    .query("medicoes")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .collect();
  return await directBilledOutsideMedicoes(ctx, projectId, medicoes);
}
