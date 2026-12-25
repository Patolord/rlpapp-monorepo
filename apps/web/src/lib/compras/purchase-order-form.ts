import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { parseCurrencyToCents } from "@rlpapp/shared";
import { type Discipline, disciplineOf } from "@rlpapp/shared/compras/disciplines";
import {
  brasiliaYearOf,
  parsePurchaseOrderNumber,
  type PurchaseOrderBilling,
  type PurchaseOrderDeliveryLocation,
  type PurchaseOrderStatus,
} from "@rlpapp/shared/compras/purchaseOrders";

import { civilDateFromInput, civilDateToInput } from "@/lib/civil-date";

/**
 * Formulário de OC (nova ou edição): os valores como o usuário digita, a
 * conversão para os argumentos de `purchaseOrders.create` / `update` e as
 * validações que dá para fazer antes de chamar o backend (que valida de novo).
 * Datas sem hora seguem a convenção da API: meio-dia UTC do dia.
 */

export type InitialPurchaseOrderStatus = Extract<
  PurchaseOrderStatus,
  "draft" | "awaiting_authorization"
>;

export type PurchaseOrderFormValues = {
  /** Vazio: o backend dá o próximo número da sequência. */
  number: string;
  supplierId: string;
  supplierNameRaw: string;
  discipline: "" | Discipline;
  description: string;
  /** Em reais, como digitado ("1.234,56"). */
  amount: string;
  billing: "" | PurchaseOrderBilling;
  deliveryLocation: "" | PurchaseOrderDeliveryLocation;
  /** yyyy-mm-dd de um input date. */
  issuedAt: string;
  expectedDeliveryAt: string;
  status: InitialPurchaseOrderStatus;
  notes: string;
  pdfSharePointUrl: string;
};

export type ParsedPurchaseOrderForm = {
  number: string | null;
  supplierId: Id<"suppliers"> | null;
  supplierNameRaw: string | null;
  discipline: Discipline | null;
  description: string | null;
  amountCents: number;
  billing: PurchaseOrderBilling | null;
  deliveryLocation: PurchaseOrderDeliveryLocation | null;
  issuedAt: number;
  expectedDeliveryAt: number | null;
  status: InitialPurchaseOrderStatus;
  notes: string | null;
  pdfSharePointUrl: string | null;
};

/** O que o formulário de edição lê de uma OC (`purchaseOrders.get`). */
export type PurchaseOrderFormSource = {
  number: string;
  supplierId: Id<"suppliers"> | null;
  supplierNameRaw: string | null;
  discipline: string | null;
  description: string | null;
  amountCents: number;
  billing: PurchaseOrderBilling | null;
  deliveryLocation: PurchaseOrderDeliveryLocation | null;
  issuedAt: number;
  expectedDeliveryAt: number | null;
  notes: string | null;
  pdfSharePointUrl: string | null;
};

export function emptyPurchaseOrderForm(today: string): PurchaseOrderFormValues {
  return {
    number: "",
    supplierId: "",
    supplierNameRaw: "",
    discipline: "",
    description: "",
    amount: "",
    billing: "",
    deliveryLocation: "",
    issuedAt: today,
    expectedDeliveryAt: "",
    status: "awaiting_authorization",
    notes: "",
    pdfSharePointUrl: "",
  };
}

/**
 * Valor em reais como se digita no Brasil: milhar com ponto (opcional) e
 * centavos com vírgula. Recusa "10.50" (que viraria R$ 1.050,00) e "10,50,20".
 */
const PT_BR_AMOUNT = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/;

const amountFormat = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 123456 → "1.234,56", para o campo de valor. */
export function centsToAmountInput(cents: number): string {
  return amountFormat.format(cents / 100);
}

/**
 * "1.234,56" → 123456; `null` para o que não é um valor. Só o "R$" do começo e
 * os espaços das pontas saem; um espaço no meio ("10 50") é recusado, não juntado.
 */
export function parseAmountInput(value: string): number | null {
  const amount = value.trim().replace(/^R\$\s*/i, "");
  return PT_BR_AMOUNT.test(amount) ? parseCurrencyToCents(amount) : null;
}

export function purchaseOrderFormFromOrder(
  order: PurchaseOrderFormSource
): PurchaseOrderFormValues {
  return {
    number: order.number,
    supplierId: order.supplierId ?? "",
    supplierNameRaw: order.supplierId ? "" : (order.supplierNameRaw ?? ""),
    // O texto da planilha fora da lista não tem opção: sem escolha, fica como está.
    discipline: disciplineOf(order.discipline) ?? "",
    description: order.description ?? "",
    amount: centsToAmountInput(order.amountCents),
    billing: order.billing ?? "",
    deliveryLocation: order.deliveryLocation ?? "",
    issuedAt: civilDateToInput(order.issuedAt),
    expectedDeliveryAt: civilDateToInput(order.expectedDeliveryAt),
    // Na edição o status muda pelas ações da OC, não pelo formulário.
    status: "awaiting_authorization",
    notes: order.notes ?? "",
    pdfSharePointUrl: order.pdfSharePointUrl ?? "",
  };
}

function text(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export type ParseResult =
  | { ok: true; value: ParsedPurchaseOrderForm }
  | { ok: false; error: string };

/** Valida e converte o formulário; o erro sai pronto para um toast. */
export function parsePurchaseOrderForm(values: PurchaseOrderFormValues): ParseResult {
  let number: string | null = null;
  const rawNumber = text(values.number);
  if (rawNumber) {
    const parsed = parsePurchaseOrderNumber(rawNumber);
    if (!parsed) {
      return { ok: false, error: "Número da OC no formato AA.NNNNNCO (ex.: 26.37838CO)" };
    }
    number = parsed.number;
  }

  const amountCents = values.amount.trim() ? parseAmountInput(values.amount) : 0;
  if (amountCents === null) {
    return { ok: false, error: "Valor no formato 1.234,56 (vírgula para os centavos)" };
  }
  if (amountCents <= 0) return { ok: false, error: "Informe o valor da OC (maior que zero)" };

  const issuedAt = civilDateFromInput(values.issuedAt);
  if (issuedAt === null) return { ok: false, error: "Informe a data de emissão" };
  if (number) {
    const year = parsePurchaseOrderNumber(number)?.year;
    if (year !== undefined && year !== brasiliaYearOf(issuedAt)) {
      return {
        ok: false,
        error: `A OC ${number} é de ${year}: a data de emissão tem que ser desse ano`,
      };
    }
  }

  const expectedDeliveryAt = values.expectedDeliveryAt
    ? civilDateFromInput(values.expectedDeliveryAt)
    : null;

  const pdfSharePointUrl = text(values.pdfSharePointUrl);
  if (pdfSharePointUrl && !/^https:\/\//i.test(pdfSharePointUrl)) {
    return { ok: false, error: "O link do PDF tem que começar com https://" };
  }

  const supplierId = values.supplierId ? (values.supplierId as Id<"suppliers">) : null;
  return {
    ok: true,
    value: {
      number,
      supplierId,
      supplierNameRaw: supplierId ? null : text(values.supplierNameRaw),
      discipline: values.discipline || null,
      description: text(values.description),
      amountCents,
      billing: values.billing || null,
      deliveryLocation: values.deliveryLocation || null,
      issuedAt,
      expectedDeliveryAt,
      status: values.status,
      notes: text(values.notes),
      pdfSharePointUrl,
    },
  };
}

/** Argumentos de `purchaseOrders.create` (sem a obra): vazio fica de fora. */
export function toCreateArgs(form: ParsedPurchaseOrderForm) {
  return {
    number: form.number ?? undefined,
    supplierId: form.supplierId ?? undefined,
    supplierNameRaw: form.supplierNameRaw ?? undefined,
    discipline: form.discipline ?? undefined,
    description: form.description ?? undefined,
    amountCents: form.amountCents,
    billing: form.billing ?? undefined,
    deliveryLocation: form.deliveryLocation ?? undefined,
    issuedAt: form.issuedAt,
    expectedDeliveryAt: form.expectedDeliveryAt ?? undefined,
    status: form.status,
    notes: form.notes ?? undefined,
    pdfSharePointUrl: form.pdfSharePointUrl ?? undefined,
  };
}

export type PurchaseOrderUpdatePatch = {
  number?: string;
  supplierId?: Id<"suppliers"> | null;
  supplierNameRaw?: string | null;
  discipline?: Discipline | null;
  description?: string | null;
  amountCents?: number;
  billing?: PurchaseOrderBilling | null;
  deliveryLocation?: PurchaseOrderDeliveryLocation | null;
  issuedAt?: number;
  expectedDeliveryAt?: number | null;
  notes?: string | null;
  pdfSharePointUrl?: string | null;
};

/**
 * Argumentos de `purchaseOrders.update`: só o que mudou em relação à OC
 * aberta (`null` apaga o campo). O fornecedor vai junto, id e nome, quando um
 * dos dois muda. Sem `initial` (a OC aberta não passa nas validações do
 * formulário), vai tudo.
 */
export function toUpdatePatch(
  initial: ParsedPurchaseOrderForm | null,
  next: ParsedPurchaseOrderForm
): PurchaseOrderUpdatePatch {
  if (!initial) {
    const { status: _status, number, ...fields } = next;
    return number === null ? fields : { ...fields, number };
  }
  const patch: PurchaseOrderUpdatePatch = {};
  if (next.number !== null && next.number !== initial.number) patch.number = next.number;
  if (
    next.supplierId !== initial.supplierId ||
    next.supplierNameRaw !== initial.supplierNameRaw
  ) {
    patch.supplierId = next.supplierId;
    patch.supplierNameRaw = next.supplierNameRaw;
  }
  if (next.discipline !== initial.discipline) patch.discipline = next.discipline;
  if (next.description !== initial.description) patch.description = next.description;
  if (next.amountCents !== initial.amountCents) patch.amountCents = next.amountCents;
  if (next.billing !== initial.billing) patch.billing = next.billing;
  if (next.deliveryLocation !== initial.deliveryLocation) {
    patch.deliveryLocation = next.deliveryLocation;
  }
  if (next.issuedAt !== initial.issuedAt) patch.issuedAt = next.issuedAt;
  if (next.expectedDeliveryAt !== initial.expectedDeliveryAt) {
    patch.expectedDeliveryAt = next.expectedDeliveryAt;
  }
  if (next.notes !== initial.notes) patch.notes = next.notes;
  if (next.pdfSharePointUrl !== initial.pdfSharePointUrl) {
    patch.pdfSharePointUrl = next.pdfSharePointUrl;
  }
  return patch;
}

/**
 * Data de um evento da OC (autorização, entrega) para `setStatus`: vazio ou
 * hoje fica de fora, e o backend usa o instante atual.
 */
export function eventDateFromInput(value: string, today: string): number | undefined {
  if (!value || value === today) return undefined;
  return civilDateFromInput(value) ?? undefined;
}
