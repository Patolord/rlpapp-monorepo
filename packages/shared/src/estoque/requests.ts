/** Status de um pedido de material (igual a `inventoryRequestStatus` do backend). */
export type InventoryRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled"
  | "fulfilled";

/**
 * O que a tela mostra: o status gravado e, enquanto o pedido aprovado espera o
 * resto, "Enviado em parte". Esse não é gravado: sai do que já foi enviado.
 */
export type InventoryRequestDisplayStatus = InventoryRequestStatus | "partially_sent";

export const INVENTORY_REQUEST_STATUS_LABELS: Record<InventoryRequestDisplayStatus, string> = {
  pending: "Pendente",
  approved: "Aprovado",
  partially_sent: "Enviado em parte",
  rejected: "Recusado",
  cancelled: "Cancelado",
  fulfilled: "Enviado",
};

type RequestItemProgress = { quantity: number; sentQuantity: number };

/** Folga para somas de quantidades quebradas (0,1 + 0,2). */
const QUANTITY_EPSILON = 1e-6;

/** Quanto falta enviar de um item; nunca negativo. */
export function remainingToSend(item: RequestItemProgress): number {
  const remaining = item.quantity - item.sentQuantity;
  if (remaining <= QUANTITY_EPSILON) return 0;
  return Math.round(remaining * 1e6) / 1e6;
}

export function isRequestFullySent(items: readonly RequestItemProgress[]): boolean {
  return items.every((item) => remainingToSend(item) === 0);
}

export function inventoryRequestDisplayStatus(request: {
  status: InventoryRequestStatus;
  items: readonly RequestItemProgress[];
}): InventoryRequestDisplayStatus {
  return request.status === "approved" && request.items.some((item) => item.sentQuantity > 0)
    ? "partially_sent"
    : request.status;
}

/** "enviado 8 de 10", ou só "enviado" quando o item saiu todo; `null` se nada saiu. */
export function requestItemProgressLabel(item: RequestItemProgress): string | null {
  if (item.sentQuantity <= 0) return null;
  if (remainingToSend(item) === 0) return "enviado";
  const format = (value: number) => value.toLocaleString("pt-BR");
  return `enviado ${format(item.sentQuantity)} de ${format(item.quantity)}`;
}
