import { omitNulls } from "@rlpapp/shared/compactRow";
import { priceEventWarnings } from "@rlpapp/shared/compras/priceFreshness";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { MaterialDimensions } from "./catalog";
import { buildPriceHistory, type PriceChange } from "./priceHistory";
import { isUsablePriceEvent } from "./priceSelection";
import { priceAgeDays, priceFreshness, suggestedUnitPriceCents } from "./pricing";
import { normalizeText } from "../kernel/text";

/** Leitura de eventos de preço: listas, último preço por fornecedor, histórico. */

type PriceEventForView = {
  _id: Id<"priceEvents">;
  _creationTime: number;
  rawDescription?: string;
  materialId?: Id<"materials">;
  supplierId?: Id<"suppliers">;
  supplierNameRaw?: string;
  unitPriceCents: number;
  unit?: string;
  quantity?: number;
  source:
    | "manual"
    | "quote"
    | "purchase"
    | "invoice"
    | "whatsapp"
    | "supplier_form"
    | "excel_import";
  occurredAt: number;
  validUntil?: number;
  projectId?: Id<"projects">;
  takeoffId?: Id<"takeoffs">;
  takeoffItemId?: Id<"takeoffItems">;
  dimensions?: MaterialDimensions;
  notes?: string;
  quoteProposalId?: Id<"quoteProposals">;
  reviewStatus?: "unreviewed" | "reviewed" | "ignored" | "duplicate";
  needsReview: boolean;
  createdAt: number;
};

async function priceEventNames(ctx: { db: QueryCtx["db"] }, event: PriceEventForView) {
  let materialName: string | null = null;
  if (event.materialId) {
    const material = await ctx.db.get("materials", event.materialId);
    materialName = material?.name ?? null;
  }

  let supplierName = event.supplierNameRaw ?? "Fornecedor desconhecido";
  if (event.supplierId) {
    const supplier = await ctx.db.get("suppliers", event.supplierId);
    if (supplier) supplierName = supplier.name;
  }
  return { materialName, supplierName };
}

function hasSupplier(event: PriceEventForView): boolean {
  return Boolean(event.supplierId || event.supplierNameRaw?.trim());
}

/** Linha enxuta das listas (`priceEventCompactRowValidator`). */
export async function toPriceEventCompactRow(
  ctx: { db: QueryCtx["db"] },
  event: PriceEventForView
) {
  const { materialName, supplierName } = await priceEventNames(ctx, event);
  return omitNulls({
    _id: event._id,
    rawDescription: event.rawDescription ?? null,
    materialId: event.materialId ?? null,
    materialName,
    supplierId: event.supplierId ?? null,
    supplierName,
    noSupplier: hasSupplier(event) ? null : (true as const),
    unitPriceCents: event.unitPriceCents,
    unit: event.unit ?? null,
    source: event.source,
    occurredAt: event.occurredAt,
    reviewStatus: event.reviewStatus ?? null,
    needsReview: event.needsReview,
  });
}

/** Evento como a UI o mostra: nomes resolvidos, idade, frescor e avisos. */
export async function enrichPriceEvent(
  ctx: { db: QueryCtx["db"] },
  event: PriceEventForView,
  now: number
) {
  const { materialName, supplierName } = await priceEventNames(ctx, event);
  const freshness = priceFreshness(event.occurredAt, now);
  const warnings = priceEventWarnings({
    needsReview: event.needsReview,
    hasMaterial: Boolean(event.materialId),
    hasSupplier: hasSupplier(event),
    unit: event.unit,
    freshness,
  });

  return {
    _id: event._id,
    _creationTime: event._creationTime,
    rawDescription: event.rawDescription ?? null,
    materialId: event.materialId ?? null,
    materialName,
    supplierId: event.supplierId ?? null,
    supplierName,
    unitPriceCents: event.unitPriceCents,
    unit: event.unit ?? null,
    quantity: event.quantity ?? null,
    source: event.source,
    occurredAt: event.occurredAt,
    validUntil: event.validUntil ?? null,
    projectId: event.projectId ?? null,
    takeoffId: event.takeoffId ?? null,
    takeoffItemId: event.takeoffItemId ?? null,
    dimensions: event.dimensions ?? null,
    notes: event.notes ?? null,
    quoteProposalId: event.quoteProposalId ?? null,
    reviewStatus: event.reviewStatus ?? null,
    needsReview: event.needsReview,
    createdAt: event.createdAt,
    ageDays: priceAgeDays(event.occurredAt, now),
    freshness,
    suggestedUnitPriceCents: suggestedUnitPriceCents(
      event.unitPriceCents,
      freshness
    ),
    warnings,
  };
}

export type ListPriceEventsInput = {
  now: number;
  materialId?: Id<"materials">;
  projectId?: Id<"projects">;
  takeoffId?: Id<"takeoffs">;
  supplierId?: Id<"suppliers">;
  /** Período de `occurredAt` (ms, inclusivo). */
  from?: number;
  to?: number;
  limit?: number;
};

// Projeto ou takeoff com período (sem índice por data) e fornecedor + material:
// lê no máximo isto antes de filtrar.
const FILTERED_SCAN_LIMIT = 1000;

/**
 * Preços mais recentes primeiro. Com período (`from`/`to`), fornecedor e
 * material usam os índices por data do preço, então um preço antigo lançado
 * hoje (histórico retroativo) aparece no período certo.
 */
export async function listPriceEvents(
  ctx: QueryCtx,
  input: ListPriceEventsInput
) {
  const limit = Math.min(Math.max(input.limit ?? 100, 1), 500);
  const hasPeriod = input.from !== undefined || input.to !== undefined;
  const from = input.from ?? Number.MIN_SAFE_INTEGER;
  const to = input.to ?? Number.MAX_SAFE_INTEGER;
  const inPeriod = (event: { occurredAt: number }) =>
    event.occurredAt >= from && event.occurredAt <= to;
  const newestFirst = (a: { occurredAt: number }, b: { occurredAt: number }) =>
    b.occurredAt - a.occurredAt;
  let events;

  if (input.supplierId) {
    const supplierId = input.supplierId;
    const query = ctx.db
      .query("priceEvents")
      .withIndex("by_supplier_and_occurred_at", (q) =>
        q.eq("supplierId", supplierId).gte("occurredAt", from).lte("occurredAt", to)
      )
      .order("desc");
    events = input.materialId
      ? (await query.take(FILTERED_SCAN_LIMIT))
          .filter((event) => event.materialId === input.materialId)
          .slice(0, limit)
      : await query.take(limit);
  } else if (input.materialId) {
    const materialId = input.materialId;
    events = hasPeriod
      ? await ctx.db
          .query("priceEvents")
          .withIndex("by_material_and_occurred_at", (q) =>
            q.eq("materialId", materialId).gte("occurredAt", from).lte("occurredAt", to)
          )
          .order("desc")
          .take(limit)
      : await ctx.db
          .query("priceEvents")
          .withIndex("by_material_and_occurred_at", (q) => q.eq("materialId", materialId))
          .order("desc")
          .take(limit);
  } else if (input.projectId || input.takeoffId) {
    const scan = hasPeriod ? FILTERED_SCAN_LIMIT : limit;
    const rows = input.projectId
      ? await ctx.db
          .query("priceEvents")
          .withIndex("by_project", (q) => q.eq("projectId", input.projectId))
          .order("desc")
          .take(scan)
      : await ctx.db
          .query("priceEvents")
          .withIndex("by_takeoff", (q) => q.eq("takeoffId", input.takeoffId))
          .order("desc")
          .take(scan);
    events = hasPeriod
      ? rows.filter(inPeriod).sort(newestFirst).slice(0, limit)
      : rows;
  } else {
    events = await ctx.db
      .query("priceEvents")
      .withIndex("by_occurred_at", (q) =>
        q.gte("occurredAt", from).lte("occurredAt", to)
      )
      .order("desc")
      .take(limit);
  }

  const out = [];
  for (const event of events) {
    out.push(await enrichPriceEvent(ctx, event, input.now));
  }
  return out;
}

/** Os preços mais recentes, enxutos: a lista do histórico do app. */
export async function listPriceEventRows(ctx: QueryCtx, limit = 100) {
  const events = await ctx.db
    .query("priceEvents")
    .withIndex("by_occurred_at")
    .order("desc")
    .take(Math.min(Math.max(limit, 1), 500));
  return await Promise.all(events.map((event) => toPriceEventCompactRow(ctx, event)));
}

export type ListLatestPricesForMaterialInput = {
  materialId?: Id<"materials">;
  rawDescription?: string;
  now: number;
};

/** Último preço utilizável de cada fornecedor, pelo material ou pela descrição. */
export async function listLatestPricesForMaterial(
  ctx: QueryCtx,
  input: ListLatestPricesForMaterialInput
) {
  let events = input.materialId
    ? await ctx.db
        .query("priceEvents")
        .withIndex("by_material_and_occurred_at", (q) => q.eq("materialId", input.materialId))
        .order("desc")
        .take(50)
    : [];

  if (events.length === 0 && input.rawDescription?.trim()) {
    const term = normalizeText(input.rawDescription);
    const all = await ctx.db.query("priceEvents").order("desc").take(200);
    events = all.filter(
      (e) => e.rawDescription && normalizeText(e.rawDescription).includes(term)
    );
  }

  events = events.filter(isUsablePriceEvent);

  const bySupplier = new Map<string, (typeof events)[number]>();
  for (const event of events) {
    const key = event.supplierId ?? event.supplierNameRaw ?? event._id;
    if (!bySupplier.has(key)) bySupplier.set(key, event);
  }

  const out = [];
  for (const event of bySupplier.values()) {
    out.push(await enrichPriceEvent(ctx, event, input.now));
  }
  return out.sort((a, b) => b.occurredAt - a.occurredAt).slice(0, 10);
}

export function toPriceChange(change: PriceChange | null) {
  return change
    ? {
        deltaCents: change.deltaCents,
        deltaPercent: change.deltaPercent,
        fromCents: change.fromCents,
        fromAt: change.fromAt,
      }
    : null;
}

/**
 * Histórico de preços de um material com variação: série cronológica na
 * unidade de referência, último preço por fornecedor e resumo.
 */
export async function getMaterialPriceHistory(
  ctx: QueryCtx,
  input: { materialId: Id<"materials">; now: number }
) {
  const [material, events] = await Promise.all([
    ctx.db.get("materials", input.materialId),
    ctx.db
      .query("priceEvents")
      .withIndex("by_material", (q) => q.eq("materialId", input.materialId))
      .collect(),
  ]);
  const history = buildPriceHistory(events, input.now, {
    materialUnit: material?.unit ?? null,
  });

  const supplierNames = new Map<string, string>();
  const supplierNameOf = async (event: {
    supplierId?: Id<"suppliers">;
    supplierNameRaw?: string;
  }) => {
    const fallback = event.supplierNameRaw ?? "Fornecedor desconhecido";
    if (!event.supplierId) return fallback;
    const cached = supplierNames.get(event.supplierId);
    if (cached) return cached;
    const supplier = await ctx.db.get("suppliers", event.supplierId);
    const name = supplier?.name ?? fallback;
    supplierNames.set(event.supplierId, name);
    return name;
  };

  const points = [];
  for (const point of history.points) {
    points.push({
      _id: point.event._id,
      occurredAt: point.event.occurredAt,
      unitPriceCents: point.event.unitPriceCents,
      unit: point.event.unit ?? null,
      supplierId: point.event.supplierId ?? null,
      supplierName: await supplierNameOf(point.event),
      source: point.event.source,
      needsReview: point.event.needsReview,
      change: toPriceChange(point.change),
    });
  }

  const suppliers = [];
  for (const supplier of history.suppliers) {
    suppliers.push({
      key: supplier.key,
      supplierId: supplier.supplierId,
      supplierName: await supplierNameOf(supplier.latest),
      unitPriceCents: supplier.latest.unitPriceCents,
      unit: supplier.latest.unit ?? null,
      occurredAt: supplier.latest.occurredAt,
      source: supplier.latest.source,
      freshness: priceFreshness(supplier.latest.occurredAt, input.now),
      change: toPriceChange(supplier.change),
      count: supplier.count,
    });
  }

  return {
    unit: history.unit,
    current: history.current
      ? await enrichPriceEvent(ctx, history.current, input.now)
      : null,
    summary: history.summary
      ? {
          change30d: toPriceChange(history.summary.change30d),
          change90d: toPriceChange(history.summary.change90d),
          changeFromPrevious: toPriceChange(history.summary.changeFromPrevious),
          minCents: history.summary.minCents,
          minAt: history.summary.minAt,
          maxCents: history.summary.maxCents,
          maxAt: history.summary.maxAt,
          count: history.summary.count,
          firstAt: history.summary.firstAt,
          lastAt: history.summary.lastAt,
        }
      : null,
    points,
    suppliers,
    excludedCount: history.excludedCount,
  };
}

/** Contadores do painel de Compras. */
export async function getPriceDashboardStats(ctx: QueryCtx, now: number) {
  const materials = await ctx.db.query("materials").collect();
  const suppliers = await ctx.db.query("suppliers").collect();
  const unreviewed = await ctx.db
    .query("priceEvents")
    .withIndex("by_needs_review", (q) => q.eq("needsReview", true))
    .collect();

  const recentEvents = await ctx.db
    .query("priceEvents")
    .withIndex("by_occurred_at")
    .order("desc")
    .take(30);

  let stalePrices = 0;
  for (const event of recentEvents) {
    if (priceFreshness(event.occurredAt, now) === "stale") {
      stalePrices += 1;
    }
  }

  const takeoffItems = await ctx.db.query("takeoffItems").collect();
  const takeoffsNeedingPricing = takeoffItems.filter(
    (i) => i.estimatedUnitPriceCents === undefined
  ).length;

  return {
    activeMaterials: materials.filter((m) => m.active).length,
    activeSuppliers: suppliers.filter((s) => s.active).length,
    unreviewedPrices: unreviewed.length,
    stalePrices,
    recentEvents: recentEvents.length,
    takeoffsNeedingPricing,
  };
}
