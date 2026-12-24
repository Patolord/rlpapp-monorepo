/** Idade, frescor e sugestão de um preço: contas feitas no servidor e nas telas. */
export type PriceFreshness = "fresh" | "usable" | "old" | "stale";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Idade do preço em dias, com base em `now` passado pelo cliente. */
export function priceAgeDays(occurredAt: number, now: number): number {
  return Math.max(0, Math.floor((now - occurredAt) / MS_PER_DAY));
}

export function priceFreshness(occurredAt: number, now: number): PriceFreshness {
  const age = priceAgeDays(occurredAt, now);
  if (age <= 7) return "fresh";
  if (age <= 30) return "usable";
  if (age <= 90) return "old";
  return "stale";
}

/** Markup sugerido sobre o último preço conhecido (percentual). */
export function suggestedMarkupPercent(freshness: PriceFreshness): number {
  switch (freshness) {
    case "fresh":
      return 5;
    case "usable":
      return 10;
    case "old":
      return 18;
    case "stale":
      return 0;
  }
}

export function suggestedUnitPriceCents(
  unitPriceCents: number,
  freshness: PriceFreshness
): number | null {
  if (freshness === "stale") return null;
  const markup = suggestedMarkupPercent(freshness);
  return Math.round(unitPriceCents * (1 + markup / 100));
}

/** Avisos de um evento de preço, como a pessoa lê. */
export function priceEventWarnings(event: {
  needsReview: boolean;
  hasMaterial: boolean;
  hasSupplier: boolean;
  unit?: string | null;
  freshness: PriceFreshness;
}): string[] {
  const warnings: string[] = [];
  if (event.needsReview) warnings.push("Precisa revisão");
  if (!event.hasMaterial) warnings.push("Sem material vinculado");
  if (!event.hasSupplier) warnings.push("Sem fornecedor vinculado");
  if (!event.unit?.trim()) warnings.push("Unidade ausente");
  if (event.freshness === "old") warnings.push("Preço antigo — use com cautela");
  if (event.freshness === "stale") warnings.push("Preço obsoleto — solicite cotação");
  return warnings;
}
