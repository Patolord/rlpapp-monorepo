import type { api } from "@rlpapp/backend/convex/_generated/api";
import { formatCurrency, parseCurrencyToCents } from "@rlpapp/shared/formatters";
import {
  formatRepairQuoteNumber,
  quoteTotalCents,
  repairQuoteStatus,
  type RepairQuoteStatus,
} from "@rlpapp/shared/manutencao/repairQuotes";
import type { FunctionReturnType } from "convex/server";

// Orçamentos de reparo na tela: filas, edição dos itens e a mensagem ao cliente.

export type RepairQuoteDetail = NonNullable<FunctionReturnType<typeof api.repairQuotes.get>>;
export type RepairQuoteRow = FunctionReturnType<typeof api.repairQuotes.ofOrder>[number];
export type PublicRepairQuote = NonNullable<FunctionReturnType<typeof api.repairQuotes.open>>;
type QuoteItem = RepairQuoteDetail["items"][number];

export const REPAIR_QUOTE_STATUS_VARIANT = {
  draft: "warning",
  sent: "info",
  expired: "danger",
  approved: "success",
  declined: "danger",
  discarded: "muted",
} as const satisfies Record<RepairQuoteStatus, string>;

const QUEUES = ["sem-orcamento", "a-preparar", "aguardando", "aprovados", "perdidos"] as const;
export type RepairQueue = (typeof QUEUES)[number];

export function parseRepairQueue(value: unknown): RepairQueue | undefined {
  return QUEUES.find((queue) => queue === value);
}

const QUEUE_OF_STATUS: Record<RepairQuoteStatus, Exclude<RepairQueue, "sem-orcamento">> = {
  draft: "a-preparar",
  sent: "aguardando",
  // O cliente ainda pode querer: fica onde alguém cobra a resposta.
  expired: "aguardando",
  approved: "aprovados",
  declined: "perdidos",
  discarded: "perdidos",
};

/**
 * Separa os orçamentos por fila. A preparar: equipamento parado primeiro, depois
 * o mais antigo. Aguardando: o que espera resposta há mais tempo. O resto, do
 * mais novo para o mais antigo.
 */
export function repairQueues(
  quotes: readonly RepairQuoteRow[],
  now: number
): Record<Exclude<RepairQueue, "sem-orcamento">, RepairQuoteRow[]> {
  const inQueue = (queue: RepairQueue) =>
    quotes.filter((quote) => QUEUE_OF_STATUS[repairQuoteStatus(quote, now)] === queue);
  return {
    "a-preparar": inQueue("a-preparar").sort(
      (a, b) => Number(b.stopped) - Number(a.stopped) || a.createdAt - b.createdAt
    ),
    aguardando: inQueue("aguardando").sort((a, b) => (a.sentAt ?? 0) - (b.sentAt ?? 0)),
    aprovados: inQueue("aprovados").sort((a, b) => (b.decidedAt ?? 0) - (a.decidedAt ?? 0)),
    perdidos: inQueue("perdidos").sort((a, b) => b.createdAt - a.createdAt),
  };
}

export function totalOf(quotes: readonly RepairQuoteRow[]): number {
  return quotes.reduce((sum, quote) => sum + quote.totalCents, 0);
}

export function approvedSince(quotes: readonly RepairQuoteRow[], since: number): RepairQuoteRow[] {
  return quotes.filter((quote) => quote.approved && (quote.decidedAt ?? 0) >= since);
}

// ---------------------------------------------------------------------------
// Edição dos itens: o que está digitado, que pode estar pela metade
// ---------------------------------------------------------------------------

export type ItemDraft = {
  key: string;
  description: string;
  quantity: string;
  unit: string;
  price: string;
};

let lastKey = 0;

export function emptyItem(): ItemDraft {
  lastKey += 1;
  return { key: `item-${lastKey}`, description: "", quantity: "1", unit: "un", price: "" };
}

export function priceText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
}

export function toItemDraft(item: QuoteItem): ItemDraft {
  return {
    ...emptyItem(),
    description: item.description,
    quantity: item.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 3 }),
    unit: item.unit,
    price: priceText(item.unitCents),
  };
}

function parseQuantity(text: string): number {
  return Number(text.trim().replace(/\./g, "").replace(",", "."));
}

function parsePrice(text: string): number | null {
  if (!text.trim()) return null;
  try {
    return parseCurrencyToCents(text);
  } catch {
    return null;
  }
}

/** O item como vai para o servidor; o preço em branco ou ilegível fica por preencher. */
export function fromItemDraft(draft: ItemDraft): QuoteItem {
  const quantity = parseQuantity(draft.quantity);
  return {
    description: draft.description,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    unit: draft.unit,
    unitCents: parsePrice(draft.price),
  };
}

/** Linha em branco que a pessoa adicionou e não usou. */
export function isBlankItem(draft: ItemDraft): boolean {
  return !draft.description.trim() && !draft.price.trim();
}

// ---------------------------------------------------------------------------
// Mensagem ao cliente
// ---------------------------------------------------------------------------

export function repairQuoteUrl(origin: string, token: string): string {
  return `${origin}/orcamento/${token}`;
}

/** Texto sugerido, que a pessoa revisa antes de enviar. */
export function repairQuoteMessage(
  quote: Pick<RepairQuoteDetail, "number" | "visitAt" | "address" | "problem" | "items">,
  url: string
): string {
  const day = new Date(quote.visitAt).toLocaleDateString("pt-BR");
  const place = quote.address ? ` em ${quote.address}` : "";
  return [
    `Olá! Na visita da RLP Engenharia do dia ${day}${place}, o técnico encontrou um problema:`,
    quote.problem,
    `O reparo fica em ${formatCurrency(quoteTotalCents(quote.items))} (orçamento ${formatRepairQuoteNumber(quote.number)}).`,
    `Veja as fotos e aprove por aqui:\n${url}`,
  ].join("\n\n");
}
