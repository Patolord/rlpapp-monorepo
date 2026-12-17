import {
  PURCHASE_ORDER_STATUS_TRANSITIONS,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";

/**
 * Os botões de status do detalhe da OC, a partir do fluxo do backend
 * (`PURCHASE_ORDER_STATUS_TRANSITIONS`): o passo seguinte primeiro, depois a
 * correção (voltar um passo) e por último o cancelamento. Sem
 * `compras.autorizar` (`canAuthorize`), "Autorizar" some; voltar de entregue
 * para autorizada continua, porque desfaz a entrega e não autoriza de novo.
 */

export type PurchaseOrderAction = {
  to: PurchaseOrderStatus;
  label: string;
  kind: "forward" | "back" | "cancel";
};

const FORWARD_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Reabrir como rascunho",
  awaiting_authorization: "Enviar para autorização",
  authorized: "Autorizar",
  delivered: "Registrar entrega",
  invoiced: "Registrar nota fiscal",
  cancelled: "Cancelar OC",
};

const BACK_LABELS: Partial<Record<PurchaseOrderStatus, string>> = {
  awaiting_authorization: "Voltar para rascunho",
  authorized: "Desfazer autorização",
  delivered: "Desfazer entrega",
  invoiced: "Desfazer faturamento",
};

const ORDER: PurchaseOrderStatus[] = [
  "draft",
  "awaiting_authorization",
  "authorized",
  "delivered",
  "invoiced",
];

function kindOf(from: PurchaseOrderStatus, to: PurchaseOrderStatus): PurchaseOrderAction["kind"] {
  if (to === "cancelled") return "cancel";
  if (from === "cancelled") return "forward";
  return ORDER.indexOf(to) > ORDER.indexOf(from) ? "forward" : "back";
}

const KIND_RANK: Record<PurchaseOrderAction["kind"], number> = { forward: 0, back: 1, cancel: 2 };

export function purchaseOrderActions(
  status: PurchaseOrderStatus,
  { canAuthorize }: { canAuthorize: boolean }
): PurchaseOrderAction[] {
  return PURCHASE_ORDER_STATUS_TRANSITIONS[status]
    .map((to): PurchaseOrderAction => {
      const kind = kindOf(status, to);
      const label = kind === "back" ? (BACK_LABELS[status] ?? FORWARD_LABELS[to]) : FORWARD_LABELS[to];
      return { to, label, kind };
    })
    .filter((action) => canAuthorize || !(action.to === "authorized" && action.kind === "forward"))
    .sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
}
