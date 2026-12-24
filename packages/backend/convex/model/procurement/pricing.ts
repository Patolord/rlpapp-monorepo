import { ruleViolation } from "../../lib/domainErrors";
export {
  priceAgeDays,
  priceFreshness,
  suggestedMarkupPercent,
  suggestedUnitPriceCents,
  type PriceFreshness,
} from "@rlpapp/shared/compras/priceFreshness";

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
