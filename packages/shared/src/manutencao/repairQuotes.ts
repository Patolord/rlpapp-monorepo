/**
 * Orçamento de reparo: o problema que o técnico achou numa visita, com preço,
 * para o cliente aprovar. A situação não é gravada: sai do que já aconteceu.
 */

export type RepairQuoteStatus =
  | "draft"
  | "review"
  | "ready"
  | "sent"
  | "expired"
  | "approved"
  | "declined"
  | "discarded";

export const REPAIR_QUOTE_STATUS_LABELS: Record<RepairQuoteStatus, string> = {
  draft: "A preparar",
  review: "Aguardando aprovação",
  ready: "Pronto para enviar",
  sent: "Aguardando o cliente",
  expired: "Vencido",
  approved: "Aprovado",
  declined: "Recusado",
  discarded: "Descartado",
};

/** Dias de validade sugeridos num orçamento novo. */
export const DEFAULT_VALID_DAYS = 15;

export type RepairQuoteFacts = {
  /** Quando alguém pediu a aprovação da diretoria ou da engenharia. */
  submittedAt: number | null;
  /** Quando ela foi dada. Mudar o orçamento a derruba. */
  clearedAt: number | null;
  sentAt: number | null;
  /** Fim do último dia em que o cliente pode aprovar. */
  validUntil: number | null;
  approved: boolean | null;
  discardedAt: number | null;
};

export function repairQuoteStatus(quote: RepairQuoteFacts, now: number): RepairQuoteStatus {
  if (quote.discardedAt !== null) return "discarded";
  if (quote.approved !== null) return quote.approved ? "approved" : "declined";
  if (quote.sentAt === null) {
    if (quote.clearedAt !== null) return "ready";
    return quote.submittedAt === null ? "draft" : "review";
  }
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

// ---------------------------------------------------------------------------
// Preço: fechado, como a RLP costuma vender, ou aberto em itens
// ---------------------------------------------------------------------------

export type RepairQuotePricing = "closed" | "items";

export const REPAIR_ITEM_KIND_LABELS = {
  material: "Material",
  labor: "Mão de obra",
  other: "Outros",
} as const;
export type RepairItemKind = keyof typeof REPAIR_ITEM_KIND_LABELS;

export type RepairQuotePrice = {
  /** Ausente: orçamento de antes do preço fechado, aberto em itens. */
  pricing?: RepairQuotePricing;
  closedCents?: number | null;
  items: readonly PricedItem[];
};

/** O que o cliente paga. */
export function repairQuotePriceCents({ pricing, closedCents, items }: RepairQuotePrice): number {
  return pricing === "closed" ? (closedCents ?? 0) : quoteTotalCents(items);
}

/** Itens separados em material, mão de obra e outros, cada grupo com o subtotal. */
export function repairItemGroups<Item extends PricedItem & { kind?: RepairItemKind }>(
  items: readonly Item[]
): { label: string | null; items: Item[]; totalCents: number }[] {
  // Sem nenhuma separação, um grupo só e sem título.
  if (items.every((item) => item.kind === undefined)) {
    return [{ label: null, items: [...items], totalCents: quoteTotalCents(items) }];
  }
  return (Object.keys(REPAIR_ITEM_KIND_LABELS) as RepairItemKind[])
    .map((kind) => {
      const found = items.filter((item) => (item.kind ?? "other") === kind);
      return {
        label: REPAIR_ITEM_KIND_LABELS[kind],
        items: found,
        totalCents: quoteTotalCents(found),
      };
    })
    .filter((group) => group.items.length > 0);
}

/** O que a RLP espera gastar no reparo. Só o escritório vê. */
export type RepairCosts = { materialCents: number; laborCents: number; otherCents: number };

/** O que sobra do preço antes dos impostos, em dinheiro e em parte do preço. */
export function repairMargin(
  priceCents: number,
  { materialCents, laborCents, otherCents }: RepairCosts
): { leftCents: number; share: number | null } {
  const leftCents = priceCents - materialCents - laborCents - otherCents;
  return { leftCents, share: priceCents > 0 ? leftCents / priceCents : null };
}

/** Condições usuais da RLP num reparo; a pessoa muda no orçamento. */
export const REPAIR_TERMS = {
  payment: "Em até 5 dias após a apresentação do recibo.",
  warranty:
    "12 meses para os serviços executados. A garantia dos equipamentos é a do fabricante e depende de manutenção preventiva mensal.",
  clientProvides:
    "Acesso livre ao local, ponto de energia, andaime quando necessário e serviços de alvenaria, gesso e pintura.",
} as const;

/** O número da proposta na RLP, quando alguém o digitou, ou o do app. */
export function repairQuoteName(quote: { number: number; reference?: string | null }): string {
  return quote.reference || formatRepairQuoteNumber(quote.number);
}
