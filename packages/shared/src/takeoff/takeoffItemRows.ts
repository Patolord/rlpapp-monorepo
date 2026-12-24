import { priceFreshness, suggestedUnitPriceCents } from "../compras/priceFreshness";

/** O que falta na linha do takeoff, como a pessoa lê. */
export function takeoffItemWarnings(item: {
  materialId?: string | null;
  unit?: string | null;
  estimatedUnitPriceCents?: number | null;
}): string[] {
  const warnings: string[] = [];
  if (!item.materialId) warnings.push("Sem material vinculado");
  if (!item.unit?.trim()) warnings.push("Unidade ausente");
  if (item.estimatedUnitPriceCents == null) warnings.push("Sem preço estimado");
  return warnings;
}

type Supplier = { supplier: number; unitPriceCents: number; occurredAt: number };

/** Resposta de `takeoffs.getLean`: textos repetidos são posições em `labels`. */
type TakeoffLean<ItemId, MaterialId, EventId, Dimensions, Status, Change> = {
  labels: string[];
  items: {
    _id: ItemId;
    rawDescription: string;
    quantity?: number;
    unit?: string;
    materialId?: MaterialId;
    materialName?: string;
    customDimensions?: Dimensions;
    customSpecification?: string;
    estimatedUnitPriceCents?: number;
    notes?: string;
    status?: Status;
    laborUnitPriceCents?: number;
    materialTotalCents?: number;
    laborTotalCents?: number;
    externalRemovedAt?: number;
    sheet?: number;
    section?: number;
    latestPrices?: Supplier[];
    quotes?: (Supplier & { _id: EventId; versusEstimate?: Change })[];
  }[];
};

/**
 * Os itens como as telas os leem: aba, seção e fornecedor voltam por extenso, e
 * o frescor dos preços e os avisos são calculados aqui.
 */
export function expandTakeoffItems<
  ItemId,
  MaterialId extends string,
  EventId,
  Dimensions,
  Status,
  Change,
>(
  { items, labels }: TakeoffLean<ItemId, MaterialId, EventId, Dimensions, Status, Change>,
  now: number
) {
  return items.map((item) => ({
    _id: item._id,
    rawDescription: item.rawDescription,
    quantity: item.quantity ?? null,
    unit: item.unit ?? null,
    materialId: item.materialId ?? null,
    materialName: item.materialName ?? null,
    customDimensions: item.customDimensions ?? null,
    customSpecification: item.customSpecification ?? null,
    estimatedUnitPriceCents: item.estimatedUnitPriceCents ?? null,
    notes: item.notes ?? null,
    status: item.status ?? null,
    laborUnitPriceCents: item.laborUnitPriceCents ?? null,
    materialTotalCents: item.materialTotalCents ?? null,
    laborTotalCents: item.laborTotalCents ?? null,
    externalRemovedAt: item.externalRemovedAt ?? null,
    sheet: item.sheet === undefined ? null : labels[item.sheet]!,
    section: item.section === undefined ? null : labels[item.section]!,
    warnings: takeoffItemWarnings(item),
    latestPrices: (item.latestPrices ?? []).map((price) => {
      const freshness = priceFreshness(price.occurredAt, now);
      return {
        supplierName: labels[price.supplier]!,
        unitPriceCents: price.unitPriceCents,
        occurredAt: price.occurredAt,
        freshness,
        suggestedUnitPriceCents: suggestedUnitPriceCents(price.unitPriceCents, freshness),
      };
    }),
    quotes: (item.quotes ?? []).map((quote) => ({
      _id: quote._id,
      supplierName: labels[quote.supplier]!,
      unitPriceCents: quote.unitPriceCents,
      occurredAt: quote.occurredAt,
      versusEstimate: quote.versusEstimate ?? null,
    })),
  }));
}
