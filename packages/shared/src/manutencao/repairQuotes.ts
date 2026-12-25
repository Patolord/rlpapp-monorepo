/**
 * Orçamento de reparo: o problema que o técnico achou numa visita, com preço,
 * para o cliente aprovar. A situação não é gravada: sai do que já aconteceu.
 */

export type RepairQuoteStatus =
  | "draft"
  | "sent"
  | "expired"
  | "approved"
  | "declined"
  | "discarded";

export const REPAIR_QUOTE_STATUS_LABELS: Record<RepairQuoteStatus, string> = {
  draft: "A preparar",
  sent: "Aguardando o cliente",
  expired: "Vencido",
  approved: "Aprovado",
  declined: "Recusado",
  discarded: "Descartado",
};

/** Dias de validade sugeridos num orçamento novo. */
export const DEFAULT_VALID_DAYS = 15;

export type RepairQuoteFacts = {
  sentAt: number | null;
  /** Fim do último dia em que o cliente pode aprovar. */
  validUntil: number | null;
  approved: boolean | null;
  discardedAt: number | null;
};

export function repairQuoteStatus(quote: RepairQuoteFacts, now: number): RepairQuoteStatus {
  if (quote.discardedAt !== null) return "discarded";
  if (quote.approved !== null) return quote.approved ? "approved" : "declined";
  if (quote.sentAt === null) return "draft";
  return isQuoteExpired(quote.validUntil, now) ? "expired" : "sent";
}

export function isQuoteExpired(validUntil: number | null, now: number): boolean {
  return validUntil !== null && now > validUntil;
}

export function formatRepairQuoteNumber(number: number): string {
  return `OR ${String(number).padStart(4, "0")}`;
}

export type PricedItem = { quantity: number; unitCents: number | null };

export function itemTotalCents({ quantity, unitCents }: PricedItem): number {
  return Math.round(quantity * (unitCents ?? 0));
}

export function quoteTotalCents(items: readonly PricedItem[]): number {
  return items.reduce((sum, item) => sum + itemTotalCents(item), 0);
}
