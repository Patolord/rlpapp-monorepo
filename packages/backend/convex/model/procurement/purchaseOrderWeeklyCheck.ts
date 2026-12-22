import { v, type Infer } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import { activeUsersWithPermission, notify } from "../notifications/notify";
import { purchaseOrderReconciliation, RECONCILIATION_LIST_CAP } from "./purchaseOrderQueries";

/**
 * Conferência semanal das OCs entregue como aviso (N23): toda segunda de
 * manhã, quem emite OCs (`compras.write`) recebe um resumo do que
 * `purchaseOrderReconciliation` achou, só quando há algo a resolver. O aviso
 * abre Compras → Ordens de compra no web, na fila com mais OCs.
 */

export const purchaseOrderWeeklyCheckResultValidator = v.object({
  awaitingAuthorization: v.number(),
  overdueDeliveries: v.number(),
  deliveredWithoutInvoice: v.number(),
  missingPdf: v.number(),
  sharedNumbers: v.number(),
  /** Quantas pessoas foram avisadas (0 quando não há nada a resolver). */
  notified: v.number(),
});
type WeeklyCheckResult = Infer<typeof purchaseOrderWeeklyCheckResultValidator>;
export type WeeklyCheckCounts = Omit<WeeklyCheckResult, "notified">;

/** Filas da tela Compras → Ordens de compra (`?fila=`). */
export type PurchaseOrderQueue =
  | "awaiting_authorization"
  | "overdue_delivery"
  | "without_invoice"
  | "all";

function countLabel(count: number, one: string, many: string): string {
  if (count >= RECONCILIATION_LIST_CAP) return `${RECONCILIATION_LIST_CAP}+ ${many}`;
  return `${count} ${count === 1 ? one : many}`;
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}`;
}

/**
 * Texto do aviso e a fila que ele abre; `null` quando não há nada a
 * resolver nas filas da tela (aguardando autorização, entregas atrasadas, sem
 * NF). Abre a fila com mais OCs.
 */
export function weeklyCheckSummary(
  counts: WeeklyCheckCounts
): { title: string; body: string; queue: PurchaseOrderQueue } | null {
  const parts: string[] = [];
  if (counts.awaitingAuthorization > 0) {
    parts.push(countLabel(counts.awaitingAuthorization, "aguardando autorização", "aguardando autorização"));
  }
  if (counts.overdueDeliveries > 0) {
    parts.push(countLabel(counts.overdueDeliveries, "entrega atrasada", "entregas atrasadas"));
  }
  if (counts.deliveredWithoutInvoice > 0) {
    parts.push(countLabel(counts.deliveredWithoutInvoice, "sem NF", "sem NF"));
  }
  if (counts.missingPdf > 0) {
    parts.push(countLabel(counts.missingPdf, "sem PDF", "sem PDF"));
  }
  if (counts.sharedNumbers > 0) {
    parts.push(countLabel(counts.sharedNumbers, "número em mais de uma obra", "números em mais de uma obra"));
  }
  // Sem PDF e número repetido entre obras são estados que duram (as OCs da
  // planilha sem PDF, os números que a planilha repetia): sozinhos, avisariam
  // toda segunda. Só entram no texto quando há o que resolver nas filas.
  const actionable =
    counts.awaitingAuthorization + counts.overdueDeliveries + counts.deliveredWithoutInvoice;
  if (actionable === 0) return null;

  const queues: [PurchaseOrderQueue, number][] = [
    ["awaiting_authorization", counts.awaitingAuthorization],
    ["overdue_delivery", counts.overdueDeliveries],
    ["without_invoice", counts.deliveredWithoutInvoice],
  ];
  let queue: PurchaseOrderQueue = "awaiting_authorization";
  let largest = 0;
  for (const [key, count] of queues) {
    if (count > largest) {
      queue = key;
      largest = count;
    }
  }
  return { title: "Conferência das OCs", body: `${joinList(parts)}.`, queue };
}

/** Roda a conferência semanal e avisa quem tem `compras.write`. */
export async function notifyPurchaseOrderWeeklyCheck(
  ctx: MutationCtx,
  now: number
): Promise<WeeklyCheckResult> {
  const report = await purchaseOrderReconciliation(ctx, { now });
  const counts: WeeklyCheckCounts = {
    awaitingAuthorization: report.awaitingAuthorization.length,
    overdueDeliveries: report.overdueDeliveries.length,
    deliveredWithoutInvoice: report.deliveredWithoutInvoice.length,
    missingPdf: report.missingPdf.length,
    sharedNumbers: report.sharedNumbers.length,
  };
  const summary = weeklyCheckSummary(counts);
  if (!summary) return { ...counts, notified: 0 };

  const recipients = await activeUsersWithPermission(ctx, "compras.write");
  const notified = await notify(ctx, recipients, {
    kind: "N23",
    category: "compras_estoque",
    title: summary.title,
    body: summary.body,
    target: "ordens_compra",
    params: { fila: summary.queue },
  });
  return { ...counts, notified };
}
