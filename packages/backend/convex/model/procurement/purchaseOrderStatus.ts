import {
  canTransitionPurchaseOrder,
  PURCHASE_ORDER_STATUS_LABELS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import {
  assertPurchaseOrderDate,
  assertStatusFields,
  cleanText,
  inferPurchaseOrderStatus,
  requireOpenProject,
} from "./purchaseOrderRules";
import { assertCanAuthorizePurchaseOrder } from "./purchaseOrderAuthorization";

/**
 * O status de uma OC: o que os dados de uma edição ou de uma carga podem fazer
 * com ele (avançar, nunca voltar) e a mudança pelo fluxo (purchaseOrders:setStatus), a única que
 * volta um passo.
 */

/** Ordem do fluxo que os dados provam (rascunho e cancelada ficam de fora). */
const FLOW_RANK: Partial<Record<PurchaseOrderStatus, number>> & Record<
  "awaiting_authorization" | "authorized" | "delivered" | "invoiced",
  number
> = {
  awaiting_authorization: 1,
  authorized: 2,
  delivered: 3,
  invoiced: 4,
};

/** Voltar no fluxo: de cancelada, para rascunho, ou para um passo anterior. */
function isRewind(from: PurchaseOrderStatus, to: PurchaseOrderStatus): boolean {
  if (from === to) return false;
  if (from === "cancelled") return true;
  if (to === "draft") return true;
  const fromRank = FLOW_RANK[from];
  const toRank = FLOW_RANK[to];
  return fromRank !== undefined && toRank !== undefined && toRank < fromRank;
}

type Lifecycle = { invoiceNumber?: string; deliveredAt?: number; authorizedAt?: number };

/** Os passos entre a emissão e a nota, na ordem, com o dado que prova cada um. */
const PROVEN_STEPS: readonly {
  status: "authorized" | "delivered";
  isProven: (lifecycle: Lifecycle) => boolean;
}[] = [
  { status: "authorized", isProven: (lifecycle) => lifecycle.authorizedAt !== undefined },
  { status: "delivered", isProven: (lifecycle) => lifecycle.deliveredAt !== undefined },
];

/**
 * Uma edição no app segue o mesmo fluxo do setStatus: pode avançar mais de um
 * passo, mas só se os dados provarem os do meio. Uma NF não fatura a OC que
 * ninguém autorizou nem recebeu.
 */
function assertStepsProven(
  number: string,
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus,
  lifecycle: Lifecycle
): void {
  const toRank = FLOW_RANK[to];
  if (toRank === undefined) return;
  const fromRank = FLOW_RANK[from] ?? 0;
  const missing = PROVEN_STEPS.filter(
    ({ status, isProven }) =>
      FLOW_RANK[status] > fromRank && FLOW_RANK[status] < toRank && !isProven(lifecycle)
  );
  if (missing.length === 0) return;
  const steps = missing.map(({ status }) => `"${PURCHASE_ORDER_STATUS_LABELS[status]}"`).join(" e ");
  throw ruleViolation(
    `A OC ${number} está "${PURCHASE_ORDER_STATUS_LABELS[from]}" e não pode ir para "${PURCHASE_ORDER_STATUS_LABELS[to]}" sem passar por ${steps}: registre antes a autorização e a entrega`
  );
}

/**
 * Status de uma OC lançada ou editada. Numa OC nova vale o informado (ou
 * o que os dados provam). Numa que já existe, nem o status informado nem os
 * dados a fazem voltar (isso é com purchaseOrders:setStatus), e os dados só a
 * avançam quando trazem algo novo: uma edição qualquer não refaz um passo que
 * o setStatus desfez. Cancelar também segue o fluxo: OC faturada não cancela.
 *
 * `historicalLoad`: a carga da planilha de OCs de antes da data de corte
 * registra o que já aconteceu, e às vezes só tem a nota; ela pode pular passos.
 */
export function resolveStatus(
  requested: PurchaseOrderStatus | undefined,
  existing: Doc<"purchaseOrders"> | null,
  lifecycle: Lifecycle,
  options: { number: string; historicalLoad: boolean; warnings: string[] }
): PurchaseOrderStatus {
  const status = targetStatus(requested, existing, lifecycle, options.warnings);
  const current = existing?.status ?? "draft";
  if (status !== current && !options.historicalLoad) {
    assertStepsProven(options.number, current, status, lifecycle);
  }
  return status;
}

function targetStatus(
  requested: PurchaseOrderStatus | undefined,
  existing: Doc<"purchaseOrders"> | null,
  lifecycle: Lifecycle,
  warnings: string[]
): PurchaseOrderStatus {
  const inferred = inferPurchaseOrderStatus(lifecycle);
  if (!existing) return requested ?? inferred;
  if (requested) {
    const refused =
      isRewind(existing.status, requested) ||
      (requested === "cancelled" &&
        existing.status !== "cancelled" &&
        !canTransitionPurchaseOrder(existing.status, "cancelled"));
    if (!refused) return requested;
    warnings.push(
      `Status "${PURCHASE_ORDER_STATUS_LABELS[requested]}" ignorado: a OC ${existing.number} já está "${PURCHASE_ORDER_STATUS_LABELS[existing.status]}". Para voltar, use purchaseOrders:setStatus`
    );
    return existing.status;
  }
  const lifecycleChanged =
    lifecycle.invoiceNumber !== existing.invoiceNumber ||
    lifecycle.deliveredAt !== existing.deliveredAt ||
    lifecycle.authorizedAt !== existing.authorizedAt;
  return lifecycleChanged && !isRewind(existing.status, inferred) ? inferred : existing.status;
}

export type SetPurchaseOrderStatusInput = {
  purchaseOrderId: Id<"purchaseOrders">;
  status: PurchaseOrderStatus;
  /** Data do evento (autorização, entrega); padrão: agora. */
  at?: number;
  /** Quem autorizou / recebeu, se não for quem está lançando. */
  by?: string;
  invoiceNumber?: string;
};

/**
 * Muda o status seguindo o fluxo (rascunho → aguardando autorização →
 * autorizada → entregue → faturada; cancelar a qualquer momento antes de
 * faturar). Avançar registra a data e quem; voltar um passo limpa o que o
 * passo desfeito tinha registrado.
 */
export async function setPurchaseOrderStatus(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: SetPurchaseOrderStatusInput
): Promise<void> {
  const order = await ctx.db.get("purchaseOrders", input.purchaseOrderId);
  if (!order) throw notFound("OC não encontrada");
  if (order.status === input.status) return;
  if (!canTransitionPurchaseOrder(order.status, input.status)) {
    throw ruleViolation(
      `A OC ${order.number} está "${PURCHASE_ORDER_STATUS_LABELS[order.status]}" e não pode ir para "${PURCHASE_ORDER_STATUS_LABELS[input.status]}"`
    );
  }
  await requireOpenProject(ctx, order.projectId);
  const now = Date.now();
  const at = input.at ?? now;
  assertPurchaseOrderDate("A data informada", at, now);
  const by = cleanText(input.by, "O nome informado", 120) ?? user.name;

  const patch: Partial<Doc<"purchaseOrders">> = {
    status: input.status,
    updatedAt: now,
    updatedByUserId: user._id,
  };
  switch (input.status) {
    case "authorized":
      if (order.status === "awaiting_authorization" || order.status === "draft") {
        assertCanAuthorizePurchaseOrder(user, order.number);
        patch.authorizedAt = at;
        patch.authorizedBy = by;
        patch.authorizedByUserId = input.by ? undefined : user._id;
      } else {
        // Voltando de entregue: a entrega é desfeita.
        patch.deliveredAt = undefined;
        patch.receivedBy = undefined;
      }
      break;
    case "awaiting_authorization":
      patch.authorizedAt = undefined;
      patch.authorizedBy = undefined;
      patch.authorizedByUserId = undefined;
      break;
    case "draft":
      // Reabrir (de cancelada) ou voltar para rascunho recomeça o fluxo: o que
      // os passos tinham registrado sai, senão uma edição refaria o status.
      patch.authorizedAt = undefined;
      patch.authorizedBy = undefined;
      patch.authorizedByUserId = undefined;
      patch.deliveredAt = undefined;
      patch.receivedBy = undefined;
      patch.invoiceNumber = undefined;
      break;
    case "delivered":
      if (order.status === "authorized") {
        patch.deliveredAt = at;
        patch.receivedBy = by;
      } else if (order.status === "invoiced") {
        // Desfazer o faturamento: a NF registrada era a errada.
        patch.invoiceNumber = undefined;
      }
      break;
    case "invoiced": {
      const invoiceNumber =
        cleanText(input.invoiceNumber, "O número da nota fiscal", 60) ?? order.invoiceNumber;
      assertStatusFields("invoiced", { invoiceNumber });
      patch.invoiceNumber = invoiceNumber;
      break;
    }
    case "cancelled":
      break;
  }
  await ctx.db.patch("purchaseOrders", order._id, patch);
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    details: `Status: ${PURCHASE_ORDER_STATUS_LABELS[order.status]} → ${PURCHASE_ORDER_STATUS_LABELS[input.status]}`,
    changes: [{ field: "status", previousValue: order.status, newValue: input.status }],
  });
}
