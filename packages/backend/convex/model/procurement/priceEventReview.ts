import type { Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import type {
  priceEventReviewStatus,
  priceEventSource,
} from "../../schema/procurement";
import { sanitizeDimensions, type MaterialDimensions } from "./catalog";
import { enrichPriceEvent, toPriceEventCompactRow } from "./priceEvents";
import { assertProposalRoom, proposalSupplierKey } from "./quoteProposalRules";
import { missingPriceEventData } from "./pricing";
import { priceEventRecords } from "./priceEventRecord";
import { promoteTakeoffItem } from "./takeoffPromotion";
import { notFound, ruleViolation } from "../../lib/domainErrors";

/** Registro de preços e a fila de revisão da Compras. */

export type AddPriceEventInput = {
  rawDescription?: string;
  materialId?: Id<"materials">;
  supplierId?: Id<"suppliers">;
  supplierNameRaw?: string;
  unitPriceCents: number;
  unit?: string;
  quantity?: number;
  source: Infer<typeof priceEventSource>;
  occurredAt: number;
  validUntil?: number;
  projectId?: Id<"projects">;
  takeoffId?: Id<"takeoffs">;
  takeoffItemId?: Id<"takeoffItems">;
  dimensions?: MaterialDimensions;
  notes?: string;
  /** Proposta do fornecedor que trouxe o preço (ver quoteProposals). */
  quoteProposalId?: Id<"quoteProposals">;
};

/**
 * Registra um preço. Com `takeoffItemId`, preenche material, takeoff, obra,
 * unidade, descrição e medidas a partir do item; um item sem material ganha o
 * SKU da sua medida.
 */
export async function addPriceEvent(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: AddPriceEventInput,
  /**
   * createQuoteProposal already validated the proposal it just inserted (its
   * supplier, date and line count): skip re-reading it once per line.
   */
  options: { proposalChecked?: boolean } = {}
): Promise<Id<"priceEvents">> {
  if (input.unitPriceCents < 0) throw ruleViolation("Preço inválido");

  let materialId = input.materialId;
  let takeoffId = input.takeoffId;
  let projectId = input.projectId;
  let unit = input.unit?.trim() || undefined;
  let rawDescription = input.rawDescription?.trim() || undefined;
  let dimensions = sanitizeDimensions(input.dimensions);

  if (input.takeoffItemId) {
    const item = await ctx.db.get("takeoffItems", input.takeoffItemId);
    if (!item) throw notFound("Item do takeoff não encontrado");
    if (materialId && item.materialId && materialId !== item.materialId) {
      throw ruleViolation("Material diferente do vinculado ao item do takeoff");
    }
    if (!item.materialId) {
      const promoted = await promoteTakeoffItem(ctx, user, item);
      materialId = promoted.materialId;
    } else {
      materialId = item.materialId;
    }
    takeoffId ??= item.takeoffId;
    projectId ??= item.projectId;
    unit ??= item.unit?.trim() || undefined;
    rawDescription ??= item.rawDescription;
    dimensions ??= sanitizeDimensions(item.customDimensions);
  }

  if (!dimensions && materialId) {
    const material = await ctx.db.get("materials", materialId);
    dimensions = material?.dimensions;
  }

  // Um preço de proposta é do fornecedor, da data e da validade dela, como em
  // linkPriceEventsToProposal: senão cairia em outra coluna ou outra semana do
  // mapa da rodada.
  let supplierId = input.supplierId;
  let supplierNameRaw = input.supplierNameRaw?.trim() || undefined;
  let occurredAt = input.occurredAt;
  let validUntil = input.validUntil;
  if (input.quoteProposalId && !options.proposalChecked) {
    const proposal = await ctx.db.get("quoteProposals", input.quoteProposalId);
    if (!proposal) throw notFound("Proposta não encontrada");
    if (
      (supplierId || supplierNameRaw) &&
      proposalSupplierKey({ supplierId, supplierNameRaw }) !==
        proposalSupplierKey(proposal)
    ) {
      throw ruleViolation("O fornecedor do preço é diferente do da proposta");
    }
    await assertProposalRoom(ctx, proposal._id, 1);
    supplierId = proposal.supplierId;
    supplierNameRaw = proposal.supplierNameRaw;
    occurredAt = proposal.receivedAt;
    validUntil = proposal.validUntil;
  }

  const missing = missingPriceEventData({ materialId, supplierId, supplierNameRaw, unit });

  const now = Date.now();
  const eventId = await priceEventRecords.insert(ctx, {
    rawDescription,
    materialId,
    supplierId,
    supplierNameRaw,
    unitPriceCents: input.unitPriceCents,
    unit,
    quantity: input.quantity,
    source: input.source,
    occurredAt,
    validUntil,
    projectId,
    takeoffId,
    takeoffItemId: input.takeoffItemId,
    dimensions,
    notes: input.notes?.trim() || undefined,
    quoteProposalId: input.quoteProposalId,
    reviewStatus: missing.length > 0 ? "unreviewed" : "reviewed",
    createdAt: now,
    createdByUserId: user._id,
  });

  await logAudit(ctx, user, {
    action: "create",
    tableName: "priceEvents",
    recordId: eventId,
  });

  return eventId;
}

async function eventsNeedingReview(ctx: QueryCtx, limit = 100) {
  return await ctx.db
    .query("priceEvents")
    .withIndex("by_needs_review", (q) => q.eq("needsReview", true))
    .order("desc")
    .take(limit);
}

export async function listPriceReviewQueue(
  ctx: QueryCtx,
  input: { now: number; limit?: number }
) {
  const out = [];
  for (const event of await eventsNeedingReview(ctx, input.limit)) {
    out.push(await enrichPriceEvent(ctx, event, input.now));
  }
  return out;
}

/** A fila de revisão em linhas enxutas. */
export async function listPriceReviewRows(ctx: QueryCtx) {
  const events = await eventsNeedingReview(ctx);
  return await Promise.all(events.map((event) => toPriceEventCompactRow(ctx, event)));
}

export type UpdatePriceEventReviewInput = {
  eventId: Id<"priceEvents">;
  reviewStatus: Infer<typeof priceEventReviewStatus>;
  materialId?: Id<"materials">;
  supplierId?: Id<"suppliers">;
  unit?: string;
};

export async function updatePriceEventReview(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: UpdatePriceEventReviewInput
): Promise<void> {
  const event = await ctx.db.get("priceEvents", input.eventId);
  if (!event) throw notFound("Evento de preço não encontrado");

  const materialId = input.materialId ?? event.materialId;
  const supplierId = input.supplierId ?? event.supplierId;
  const unit = input.unit ?? event.unit;

  // "Revisado" sai da fila; preço incompleto não chega a ser revisado, senão
  // ficaria marcado e na fila ao mesmo tempo.
  const missing = missingPriceEventData({
    materialId,
    supplierId,
    supplierNameRaw: event.supplierNameRaw,
    unit,
  });
  if (input.reviewStatus === "reviewed" && missing.length > 0) {
    throw ruleViolation(
      `Para marcar como revisado, informe ${missing.join(", ").replace(/, ([^,]*)$/, " e $1")}. Se este preço não serve, use "Ignorar"`
    );
  }
  await priceEventRecords.patch(ctx, event, {
    reviewStatus: input.reviewStatus,
    materialId,
    supplierId,
    unit: unit?.trim() || undefined,
  });

  await logAudit(ctx, user, {
    action: "review",
    tableName: "priceEvents",
    recordId: input.eventId,
    details: input.reviewStatus,
  });
}
