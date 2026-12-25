/**
 * O cálculo do resultado de uma obra, sem banco: recebe os totais e devolve o
 * comprometido, o custo previsto e o lucro. Regras:
 *
 * - O custo previsto de uma linha é o informado pela engenharia ou, sem ele, o
 *   orçado; nunca menos do que já está comprometido.
 * - O imposto incide sobre o que a RLP fatura: o contrato menos o material
 *   faturado direto ao cliente.
 * - Sem contrato, custo orçado ou imposto, não há lucro previsto: `gaps` diz o
 *   que falta, em vez de mostrar um lucro alto demais.
 */

export const COST_LINES = ["material", "labor", "other"] as const;
export type CostLineKey = (typeof COST_LINES)[number];

/** O que impede o lucro previsto ou deixa custo de fora. */
export type ResultGap = "contract" | "budget" | "tax" | "stock" | "truncated";

/** Faltas que deixam o lucro sem conta; "stock" só avisa do custo que ficou de fora. */
const BLOCKING_GAPS: readonly ResultGap[] = ["contract", "budget", "tax", "truncated"];

export type CostLineInput = {
  budgetCents?: number;
  expectedOverrideCents?: number;
  committedCents: number;
};

export type ProjectResultInput = {
  contractCents: number;
  /** Compras faturadas pelo fornecedor direto ao cliente. */
  directBilledCents: number;
  taxPercent?: number;
  lines: Record<CostLineKey, CostLineInput>;
  /** Material do estoque central foi enviado à obra (o custo dele não entra). */
  hasStockTransfers: boolean;
  /** Alguma leitura parou no limite: os totais são parciais. */
  truncated: boolean;
};

export function calculateProjectResult(input: ProjectResultInput) {
  const lines = COST_LINES.map((key) => {
    const { budgetCents, expectedOverrideCents, committedCents } = input.lines[key];
    return {
      key,
      budgetCents: budgetCents ?? null,
      expectedOverrideCents: expectedOverrideCents ?? null,
      committedCents,
      expectedCents: Math.max(expectedOverrideCents ?? budgetCents ?? 0, committedCents),
    };
  });
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const committedCents = sum(lines.map((line) => line.committedCents));
  const budgetCents = sum(lines.map((line) => line.budgetCents ?? 0));
  const expectedCents = sum(lines.map((line) => line.expectedCents));

  const taxableCents = Math.max(0, input.contractCents - input.directBilledCents);
  const taxCents =
    input.taxPercent === undefined ? null : Math.round((taxableCents * input.taxPercent) / 100);

  const gaps: ResultGap[] = [];
  if (input.contractCents <= 0) gaps.push("contract");
  if (input.lines.material.budgetCents === undefined || input.lines.labor.budgetCents === undefined) {
    gaps.push("budget");
  }
  if (taxCents === null) gaps.push("tax");
  if (input.truncated) gaps.push("truncated");
  if (input.hasStockTransfers) gaps.push("stock");

  const net =
    taxCents === null || gaps.some((gap) => BLOCKING_GAPS.includes(gap))
      ? null
      : input.contractCents - taxCents;
  const expectedProfitCents = net === null ? null : net - expectedCents;
  return {
    contractCents: input.contractCents,
    directBilledCents: input.directBilledCents,
    taxPercent: input.taxPercent ?? null,
    taxCents,
    lines,
    committedCents,
    budgetCents,
    expectedCents,
    /** Contrato menos o comprometido, antes de imposto e do que falta comprar. */
    uncommittedCents: input.contractCents - committedCents,
    budgetedProfitCents: net === null ? null : net - budgetCents,
    expectedProfitCents,
    /** Lucro previsto sobre o contrato, em % com uma casa. */
    expectedMarginPercent:
      expectedProfitCents === null
        ? null
        : Math.round((expectedProfitCents / input.contractCents) * 1000) / 10,
    /** Previsto menos orçado: negativo é lucro perdido desde o orçamento. */
    varianceCents: net === null ? null : budgetCents - expectedCents,
    gaps,
  };
}

/** Da obra que mais perdeu lucro para a que mais ganhou; as incompletas no fim, pelo nome. */
export function compareByVariance(
  a: { varianceCents: number | null; projectName: string },
  b: { varianceCents: number | null; projectName: string }
): number {
  if (a.varianceCents !== null && b.varianceCents !== null && a.varianceCents !== b.varianceCents) {
    return a.varianceCents - b.varianceCents;
  }
  if ((a.varianceCents === null) !== (b.varianceCents === null)) {
    return a.varianceCents === null ? 1 : -1;
  }
  return a.projectName.localeCompare(b.projectName, "pt-BR");
}
