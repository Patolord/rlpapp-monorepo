import type { CashDue } from "@rlpapp/shared/financeiro/cashflow";
import { v, type Infer } from "convex/values";

/** Um valor a pagar ou a receber, ainda sem dizer em que dia pesa no caixa. */

export const cashItemKind = v.union(
  v.literal("medicao"),
  // Medição em rascunho ou ainda por fazer, no ritmo dos últimos meses.
  v.literal("medicao_expected"),
  v.literal("purchase_order"),
  v.literal("contract"),
  v.literal("payroll"),
  v.literal("payroll_charges"),
  v.literal("revenue_tax"),
  v.literal("entry")
);

export type CashItem = Omit<CashDue, "dueOn"> & {
  kind: Infer<typeof cashItemKind>;
  /** Medição, OC, contrato ou lançamento de origem; null no que é soma. */
  sourceId: string | null;
  label: string;
  projectName: string | null;
  projectSlug: string | null;
  amountCents: number;
  /** null = devido, sem data nenhuma para supor. */
  dueOn: string | null;
};

/** O que cada leitura da origem precisa saber. */
export type CashWindow = {
  today: string;
  /** Último dia que o saldo informado já cobre. */
  knownThrough: string;
  end: string;
};
