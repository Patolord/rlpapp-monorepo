import { priceAgeDays, priceEventWarnings, priceFreshness } from "./priceFreshness";

/** Linha de `priceEvents.listRows` e `reviewRows`. */
type PriceEventCompactRow<EventId, MaterialId, SupplierId, Source, Status> = {
  _id: EventId;
  rawDescription?: string;
  materialId?: MaterialId;
  materialName?: string;
  supplierId?: SupplierId;
  supplierName: string;
  /** Presente quando o evento não tem fornecedor, nem o nome bruto. */
  noSupplier?: true;
  unitPriceCents: number;
  unit?: string;
  source: Source;
  occurredAt: number;
  reviewStatus?: Status;
  needsReview: boolean;
};

/** A linha com os nulos, a idade, o frescor e os avisos de volta. */
export function expandPriceEventRow<EventId, MaterialId, SupplierId, Source, Status>(
  row: PriceEventCompactRow<EventId, MaterialId, SupplierId, Source, Status>,
  now: number
) {
  const freshness = priceFreshness(row.occurredAt, now);
  return {
    _id: row._id,
    rawDescription: row.rawDescription ?? null,
    materialId: row.materialId ?? null,
    materialName: row.materialName ?? null,
    supplierId: row.supplierId ?? null,
    supplierName: row.supplierName,
    unitPriceCents: row.unitPriceCents,
    unit: row.unit ?? null,
    source: row.source,
    occurredAt: row.occurredAt,
    reviewStatus: row.reviewStatus ?? null,
    needsReview: row.needsReview,
    ageDays: priceAgeDays(row.occurredAt, now),
    freshness,
    warnings: priceEventWarnings({
      needsReview: row.needsReview,
      hasMaterial: row.materialId !== undefined,
      hasSupplier: !row.noSupplier,
      unit: row.unit,
      freshness,
    }),
  };
}
