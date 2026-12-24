import { v } from "convex/values";
import type { Doc } from "../../_generated/dataModel";
import { ruleViolation } from "../../lib/domainErrors";
import { isValidTimestamp } from "../kernel/timestamp";

/**
 * Faturamento e recebimento de uma medição (`medicaoBillingFields` no schema):
 * nota fiscal, vencimento, retenção, faturamento direto e o que foi recebido.
 * A nota é editável em qualquer status; o recebimento só entra numa medição
 * aprovada, e a marca como paga (medicoes.ts, `setMedicaoBilling`).
 */

type BillingDoc = Pick<
  Doc<"medicoes">,
  | "invoiceNumber"
  | "invoiceIssuedAt"
  | "dueDate"
  | "receivedAt"
  | "receivedCents"
  | "retentionCents"
  | "directBillingCents"
>;

/** `null` limpa o campo; omitir mantém o valor atual. */
export type MedicaoBillingInput = {
  invoiceNumber?: string | null;
  invoiceIssuedAt?: number | null;
  dueDate?: number | null;
  receivedAt?: number | null;
  receivedCents?: number | null;
  retentionCents?: number | null;
  directBillingCents?: number | null;
};

const optionalText = v.optional(v.union(v.string(), v.null()));
const optionalNumber = v.optional(v.union(v.number(), v.null()));

export const medicaoBillingArgs = {
  /** Número da nota fiscal de serviço. */
  invoiceNumber: optionalText,
  /** Emissão da nota (ms). */
  invoiceIssuedAt: optionalNumber,
  /** Vencimento (ms). */
  dueDate: optionalNumber,
  /** Data do recebimento (ms). */
  receivedAt: optionalNumber,
  /** Valor recebido, em centavos. */
  receivedCents: optionalNumber,
  /** Retenção contratual descontada desta medição, em centavos. */
  retentionCents: optionalNumber,
  /** Parte coberta por faturamento direto de material, em centavos. */
  directBillingCents: optionalNumber,
};

export const medicaoBillingReturnFields = {
  invoiceNumber: v.union(v.string(), v.null()),
  invoiceIssuedAt: v.union(v.number(), v.null()),
  dueDate: v.union(v.number(), v.null()),
  receivedAt: v.union(v.number(), v.null()),
  receivedCents: v.union(v.number(), v.null()),
  retentionCents: v.union(v.number(), v.null()),
  directBillingCents: v.union(v.number(), v.null()),
};

export function medicaoBillingOf(medicao: BillingDoc) {
  return {
    invoiceNumber: medicao.invoiceNumber ?? null,
    invoiceIssuedAt: medicao.invoiceIssuedAt ?? null,
    dueDate: medicao.dueDate ?? null,
    receivedAt: medicao.receivedAt ?? null,
    receivedCents: medicao.receivedCents ?? null,
    retentionCents: medicao.retentionCents ?? null,
    directBillingCents: medicao.directBillingCents ?? null,
  };
}

const CENTS_LABELS = {
  receivedCents: "O valor recebido",
  retentionCents: "A retenção",
  directBillingCents: "O faturamento direto",
} as const;

const DATE_LABELS = {
  invoiceIssuedAt: "A emissão da nota",
  dueDate: "O vencimento",
  receivedAt: "A data do recebimento",
} as const;

/**
 * O que mudar no documento para os campos informados. Chaves ausentes não
 * entram no patch; `undefined` como valor apaga o campo (vindo de `null`).
 */
export function medicaoBillingPatch(input: MedicaoBillingInput): Partial<BillingDoc> {
  const patch: Partial<BillingDoc> = {};
  if (input.invoiceNumber !== undefined) {
    const invoiceNumber = input.invoiceNumber?.trim() || undefined;
    if (invoiceNumber && invoiceNumber.length > 40) {
      throw ruleViolation("O número da nota fiscal deve ter até 40 caracteres");
    }
    patch.invoiceNumber = invoiceNumber;
  }
  for (const field of Object.keys(DATE_LABELS) as (keyof typeof DATE_LABELS)[]) {
    const value = input[field];
    if (value === undefined) continue;
    if (value !== null && !isValidTimestamp(value)) {
      throw ruleViolation(`${DATE_LABELS[field]} não é uma data válida`);
    }
    patch[field] = value ?? undefined;
  }
  for (const field of Object.keys(CENTS_LABELS) as (keyof typeof CENTS_LABELS)[]) {
    const value = input[field];
    if (value === undefined) continue;
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      throw ruleViolation(`${CENTS_LABELS[field]} não pode ser negativo`);
    }
    patch[field] = value === null ? undefined : Math.round(value);
  }
  return patch;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BRT_OFFSET_MS = -3 * 60 * 60 * 1000;

/** O dia (em Brasília) em que o instante cai, contado em dias inteiros. */
function brtDay(ms: number): number {
  return Math.floor((ms + BRT_OFFSET_MS) / DAY_MS);
}

/**
 * A nota não vence antes de ser emitida. São datas sem hora: a comparação é
 * pelo dia, para que o meio-dia UTC de uma carga pela API e a meia-noite local
 * de um lançamento antigo, no mesmo dia, não se recusem.
 */
export function assertCoherentBilling(billing: BillingDoc): void {
  if (
    billing.invoiceIssuedAt !== undefined &&
    billing.dueDate !== undefined &&
    brtDay(billing.dueDate) < brtDay(billing.invoiceIssuedAt)
  ) {
    throw ruleViolation("O vencimento não pode ser anterior à emissão da nota");
  }
}
