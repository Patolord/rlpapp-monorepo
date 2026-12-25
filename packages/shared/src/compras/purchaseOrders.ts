/**
 * Ordem de compra (OC): regras e rótulos que o backend aplica e que o dashboard
 * mostra, definidos uma vez aqui.
 *
 * O número da OC segue o padrão da planilha de compras, "AA.NNNNNCO" (ex.:
 * "26.37838CO"): os dois dígitos do ano de emissão, uma sequência de cinco
 * dígitos que continua de um ano para o outro e o sufixo "CO". O mesmo número
 * pode aparecer em mais de uma obra (a OC que atende duas obras tem um PDF em
 * cada uma), então a OC é identificada pelo número junto com a obra.
 */

export const PURCHASE_ORDER_STATUSES = [
  "draft",
  "awaiting_authorization",
  "authorized",
  "delivered",
  "invoiced",
  "cancelled",
] as const;

export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

export const PURCHASE_ORDER_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: "Rascunho",
  awaiting_authorization: "Aguardando autorização",
  authorized: "Autorizada",
  delivered: "Entregue",
  invoiced: "Faturada",
  cancelled: "Cancelada",
};

/**
 * Para onde a OC pode ir a partir de cada status (`purchaseOrders:setStatus`).
 * Voltar um passo é permitido para corrigir um lançamento; uma OC cancelada só
 * volta como rascunho.
 */
export const PURCHASE_ORDER_STATUS_TRANSITIONS: Record<
  PurchaseOrderStatus,
  readonly PurchaseOrderStatus[]
> = {
  draft: ["awaiting_authorization", "cancelled"],
  awaiting_authorization: ["draft", "authorized", "cancelled"],
  authorized: ["awaiting_authorization", "delivered", "cancelled"],
  delivered: ["authorized", "invoiced", "cancelled"],
  invoiced: ["delivered"],
  cancelled: ["draft"],
};

export function canTransitionPurchaseOrder(
  from: PurchaseOrderStatus,
  to: PurchaseOrderStatus
): boolean {
  return PURCHASE_ORDER_STATUS_TRANSITIONS[from].includes(to);
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Brasília sem horário de verão (desde 2019): UTC-3 o ano todo. */
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

/**
 * Previsões de entrega antes deste instante já venceram. A previsão é um dia sem
 * hora, gravado ao meio-dia UTC: a OC só atrasa no dia seguinte, em Brasília.
 */
export function overdueDeliveryCutoff(now: number): number {
  return Math.floor((now + BRT_OFFSET_MS) / DAY_MS) * DAY_MS;
}

/**
 * O `now` das consultas de OC, igual o dia todo: as filas de entrega só mudam
 * na virada do dia em Brasília, e o mesmo argumento não baixa a lista de novo.
 */
export function purchaseOrderQueryNow(now: number): number {
  return overdueDeliveryCutoff(now) - BRT_OFFSET_MS;
}

/** Autorizada, com a previsão de entrega vencida e ainda não entregue. */
export function isPurchaseOrderDeliveryOverdue(
  order: { status: PurchaseOrderStatus; expectedDeliveryAt?: number | null },
  now: number
): boolean {
  return (
    order.status === "authorized" &&
    order.expectedDeliveryAt != null &&
    order.expectedDeliveryAt < overdueDeliveryCutoff(now)
  );
}

/**
 * As OCs que contam como compra da obra: emitidas (nem rascunho nem cancelada) e
 * não reemitidas. A original sai do total quando a que a substitui é emitida:
 * uma substituta em rascunho ou cancelada ainda não a tira.
 */
export function countedPurchaseOrders<
  Id extends string,
  Order extends { _id: Id; status: PurchaseOrderStatus; supersedesId?: Id },
>(orders: readonly Order[]): Order[] {
  const issued = orders.filter((o) => o.status !== "cancelled" && o.status !== "draft");
  const superseded = new Set(issued.flatMap((o) => (o.supersedesId ? [o.supersedesId] : [])));
  return issued.filter((o) => !superseded.has(o._id));
}

export const PURCHASE_ORDER_BILLINGS = ["direct", "rlp"] as const;
export type PurchaseOrderBilling = (typeof PURCHASE_ORDER_BILLINGS)[number];

export const PURCHASE_ORDER_BILLING_LABELS: Record<PurchaseOrderBilling, string> = {
  direct: "Faturamento direto",
  rlp: "Faturado para a RLP",
};

export const PURCHASE_ORDER_DELIVERY_LOCATIONS = ["obra", "rlp", "oficina"] as const;
export type PurchaseOrderDeliveryLocation =
  (typeof PURCHASE_ORDER_DELIVERY_LOCATIONS)[number];

export const PURCHASE_ORDER_DELIVERY_LOCATION_LABELS: Record<
  PurchaseOrderDeliveryLocation,
  string
> = {
  obra: "Obra",
  rlp: "RLP",
  oficina: "Oficina",
};

export const PURCHASE_ORDER_NUMBER_PATTERN = /^\d{2}\.\d{5}CO$/;

/** "26.37838co " → "26.37838CO". Não valida: ver `parsePurchaseOrderNumber`. */
export function normalizePurchaseOrderNumber(raw: string): string {
  return raw.trim().toUpperCase();
}

export type ParsedPurchaseOrderNumber = {
  number: string;
  /** Ano completo do prefixo (26 → 2026). */
  year: number;
  sequence: number;
};

/** Lê "AA.NNNNNCO"; `null` quando o número não segue o padrão. */
export function parsePurchaseOrderNumber(
  raw: string
): ParsedPurchaseOrderNumber | null {
  const number = normalizePurchaseOrderNumber(raw);
  if (!PURCHASE_ORDER_NUMBER_PATTERN.test(number)) return null;
  return {
    number,
    year: 2000 + Number(number.slice(0, 2)),
    sequence: Number(number.slice(3, 8)),
  };
}

export function formatPurchaseOrderNumber(year: number, sequence: number): string {
  return `${String(year % 100).padStart(2, "0")}.${String(sequence).padStart(5, "0")}CO`;
}

/** Ano civil, em Brasília, do instante `at`. */
export function brasiliaYearOf(at: number): number {
  return new Date(at + BRT_OFFSET_MS).getUTCFullYear();
}

/** 00:00 em Brasília do dia 1º de janeiro de `year`, em ms UTC. */
export function brasiliaYearStart(year: number): number {
  return Date.UTC(year, 0, 1) - BRT_OFFSET_MS;
}

/**
 * Data de corte: a partir de 01/01/2027 toda OC nasce no app e a planilha de
 * compras fica só para leitura. A carga em lote (`purchaseOrders:bulkUpsert`)
 * só aceita OCs emitidas antes dela.
 */
export const PURCHASE_ORDER_APP_CUTOFF = brasiliaYearStart(2027);

/** Datas de OC aceitas: de 2015 até um ano depois de agora. */
export const PURCHASE_ORDER_EARLIEST_DATE = brasiliaYearStart(2015);
export const PURCHASE_ORDER_MAX_FUTURE_MS = 366 * 24 * 60 * 60 * 1000;

/** Até 100 OCs por chamada de `purchaseOrders:bulkUpsert`. */
export const PURCHASE_ORDER_BULK_LIMIT = 100;
