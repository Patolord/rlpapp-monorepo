/**
 * Contas da proposta ao cliente, iguais na tela de aprovação e no backend. Os
 * valores são centavos inteiros e as divisões sempre fecham com o total.
 */

/** O custo de uma aba do orçamento, como o takeoff publicou. */
export type SheetCost = {
  materialCents: number;
  laborCents: number;
  /** Cada uma das três linhas de extras (diversos, transportes, supervisão). */
  extrasEachCents: number;
};

/**
 * Divide `totalCents` na proporção de `weights`. O centavo que sobra do
 * arredondamento vai para as maiores frações, então a soma é sempre o total.
 * Sem pesos (todos zero), divide por igual.
 */
export function distributeCents(totalCents: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [];
  const sum = weights.reduce((total, weight) => total + weight, 0);
  const shares = weights.map((weight) =>
    sum > 0 ? (totalCents * weight) / sum : totalCents / weights.length
  );
  const cents = shares.map(Math.floor);
  const missing = totalCents - cents.reduce((total, value) => total + value, 0);
  const byFraction = shares
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const { index } of byFraction.slice(0, missing)) cents[index]! += 1;
  return cents;
}

/** Quanto do valor vendido de uma aba é material: a mesma proporção do custo, com os extras rateados. */
export function saleMaterialCents(saleCents: number, cost: SheetCost): number {
  return distributeCents(saleCents, [cost.materialCents, cost.laborCents])[0]!;
}

/** Custo da aba sem BDI. */
export function sheetCostCents(cost: SheetCost): number {
  return cost.materialCents + cost.laborCents + 3 * cost.extrasEachCents;
}
