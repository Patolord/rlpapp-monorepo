import { ruleViolation } from "../../lib/domainErrors";
/** Normaliza texto para busca/alias, ignorando acentos e pontuação. */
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

type PriceEventLinks = {
  materialId?: string;
  supplierId?: string;
  supplierNameRaw?: string;
  unit?: string;
};

/** O que falta para o preço servir de referência, como a pessoa lê. */
export function missingPriceEventData(params: PriceEventLinks): string[] {
  const missing: string[] = [];
  if (!params.materialId) missing.push("o material");
  if (!params.supplierId && !params.supplierNameRaw?.trim()) missing.push("o fornecedor");
  if (!params.unit?.trim()) missing.push("a unidade");
  return missing;
}

/** Regras para marcar evento como precisando revisão. */
export function computeNeedsReview(params: PriceEventLinks): boolean {
  return missingPriceEventData(params).length > 0;
}

export function formatBrlFromCents(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function parseBrlToCents(value: string): number {
  const cleaned = value.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".");
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    throw ruleViolation("Preço inválido");
  }
  return Math.round(num * 100);
}
