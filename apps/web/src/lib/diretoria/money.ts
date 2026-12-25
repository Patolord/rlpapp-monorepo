export type MoneyTotals = {
  contractCents: number;
  /** Medições pagas pelo cliente. */
  receivedCents: number;
  /** Medições aprovadas e ainda não pagas. */
  toReceiveCents: number;
  /** Medições feitas que ninguém aprovou. */
  awaitingApprovalCents: number;
  /** Material que o fornecedor faturou direto ao cliente: a RLP não mede. */
  directBilledCents: number;
  /** O que falta medir dos contratos. */
  toMeasureCents: number;
};

/** Contratos e medições de todas as obras somados. */
export function sumMoney(
  rows: readonly {
    contractTotalCents: number;
    medidoCents: number;
    directBilledCents: number;
    aprovadoCents: number;
    pagoCents: number;
  }[]
): MoneyTotals {
  const totals: MoneyTotals = {
    contractCents: 0,
    receivedCents: 0,
    toReceiveCents: 0,
    awaitingApprovalCents: 0,
    directBilledCents: 0,
    toMeasureCents: 0,
  };
  for (const row of rows) {
    totals.contractCents += row.contractTotalCents;
    totals.receivedCents += row.pagoCents;
    totals.toReceiveCents += row.aprovadoCents;
    // `medidoCents` soma todas as medições, com as aprovadas e as pagas.
    totals.awaitingApprovalCents += row.medidoCents - row.aprovadoCents - row.pagoCents;
    const unmeasured = Math.max(0, row.contractTotalCents - row.medidoCents);
    const direct = Math.min(row.directBilledCents, unmeasured);
    totals.directBilledCents += direct;
    totals.toMeasureCents += unmeasured - direct;
  }
  return totals;
}

const compactCurrency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

/** "R$ 42,5 mil", "R$ 1,2 mi": para os números grandes dos painéis. */
export function formatCompactCurrency(cents: number): string {
  return compactCurrency.format(cents / 100);
}
