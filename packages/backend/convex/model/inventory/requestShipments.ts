import { isRequestFullySent } from "@rlpapp/shared/estoque/requests";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";

// O que já saiu do estoque para um pedido de material. Não é gravado no pedido:
// sai das transferências ligadas a ele (`inventoryDocuments.fulfillsRequestId`)
// que continuam concluídas, então um estorno desconta sozinho.

/** Pedido que a transferência atende, também das ligadas antes de `fulfillsRequestId`. */
export async function requestOfDocument(
  ctx: QueryCtx | MutationCtx,
  document: Doc<"inventoryDocuments">
): Promise<Doc<"inventoryRequests"> | null> {
  if (document.fulfillsRequestId) {
    return await ctx.db.get("inventoryRequests", document.fulfillsRequestId);
  }
  return await ctx.db
    .query("inventoryRequests")
    .withIndex("by_fulfilledByDocumentId", (q) => q.eq("fulfilledByDocumentId", document._id))
    .first();
}

async function listShipments(
  ctx: QueryCtx | MutationCtx,
  request: Doc<"inventoryRequests">
): Promise<Doc<"inventoryDocuments">[]> {
  const documents = await ctx.db
    .query("inventoryDocuments")
    .withIndex("by_fulfillsRequestId", (q) => q.eq("fulfillsRequestId", request._id))
    .collect();
  const closingId = request.fulfilledByDocumentId;
  if (closingId && !documents.some((document) => document._id === closingId)) {
    const closing = await ctx.db.get("inventoryDocuments", closingId);
    if (closing) documents.push(closing);
  }
  return documents.filter((document) => document.status === "posted");
}

export async function loadRequestItems(
  ctx: QueryCtx | MutationCtx,
  requestId: Id<"inventoryRequests">
): Promise<Doc<"inventoryRequestItems">[]> {
  return await ctx.db
    .query("inventoryRequestItems")
    .withIndex("by_request", (q) => q.eq("requestId", requestId))
    .collect();
}

/** Itens do pedido, cada um com o que já foi enviado (`sentQuantity`). */
export async function loadRequestProgress(
  ctx: QueryCtx | MutationCtx,
  request: Doc<"inventoryRequests">
): Promise<(Doc<"inventoryRequestItems"> & { sentQuantity: number })[]> {
  const [items, shipments] = await Promise.all([
    loadRequestItems(ctx, request._id),
    listShipments(ctx, request),
  ]);
  const sent = new Map<Id<"materials">, number>();
  for (const shipment of shipments) {
    const lines = await ctx.db
      .query("inventoryDocumentItems")
      .withIndex("by_document", (q) => q.eq("documentId", shipment._id))
      .collect();
    for (const line of lines) {
      sent.set(line.materialId, (sent.get(line.materialId) ?? 0) + line.quantity);
    }
  }
  return items.map((item) => ({ ...item, sentQuantity: sent.get(item.materialId) ?? 0 }));
}

/**
 * Depois do estorno de uma transferência: o pedido que ela atendia volta para
 * "Aprovado", na fila do Estoque, se o que sobrou enviado não o completa.
 */
export async function reopenRequestAfterReversal(
  ctx: MutationCtx,
  user: Doc<"users">,
  reversed: Doc<"inventoryDocuments">
): Promise<void> {
  if (reversed.type !== "transfer") return;
  const request = await requestOfDocument(ctx, reversed);
  if (!request || request.status !== "fulfilled") return;
  if (isRequestFullySent(await loadRequestProgress(ctx, request))) return;
  await ctx.db.patch("inventoryRequests", request._id, {
    status: "approved",
    fulfilledByDocumentId: undefined,
    updatedAt: Date.now(),
  });
  await logAudit(ctx, user, {
    action: "reopen",
    tableName: "inventoryRequests",
    recordId: request._id,
    details: "Transferência estornada: o pedido volta para a fila de envio",
  });
}
