import { isRequestFullySent } from "@rlpapp/shared/estoque/requests";
import type { WithoutSystemFields } from "convex/server";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";

/**
 * O pedido de material e o que já saiu para ele. O que foi enviado não é
 * gravado no pedido: sai das transferências ligadas a ele
 * (`inventoryDocuments.fulfillsRequestId`) que continuam concluídas. "Enviado"
 * é a consequência disso (`settleRequest`), ou de alguém ter encerrado o pedido
 * com o que saiu (`closedAt`). Só este arquivo grava a tabela (o ESLint barra
 * as demais).
 */

type Request = Doc<"inventoryRequests">;
/** Campos que só `settleRequest` decide. */
type SettledField = "status" | "closedAt" | "fulfilledByDocumentId";

export async function insertRequest(
  ctx: MutationCtx,
  fields: Omit<WithoutSystemFields<Request>, SettledField>
): Promise<Id<"inventoryRequests">> {
  return await ctx.db.insert("inventoryRequests", { ...fields, status: "pending" });
}

/** O que alguém decide sobre um pedido pendente. */
export async function decideRequest(
  ctx: MutationCtx,
  request: Request,
  status: "approved" | "rejected" | "cancelled",
  review: Partial<Pick<Request, "reviewedByUserId" | "reviewedAt" | "reviewNotes">> = {}
): Promise<void> {
  await ctx.db.patch("inventoryRequests", request._id, {
    ...review,
    status,
    updatedAt: Date.now(),
  });
}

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
  const inEffect = await Promise.all(documents.map((document) => isInEffect(ctx, document)));
  return documents.filter((_, index) => inEffect[index]);
}

/** A saída vale: não foi estornada, ou o estorno dela também foi. */
async function isInEffect(
  ctx: QueryCtx | MutationCtx,
  document: Doc<"inventoryDocuments">
): Promise<boolean> {
  if (document.status !== "reversed" || !document.reversedByDocumentId) {
    return document.status === "posted";
  }
  const reversal = await ctx.db.get("inventoryDocuments", document.reversedByDocumentId);
  return reversal !== null && !(await isInEffect(ctx, reversal));
}

/** A movimentação que está sendo desfeita ou refeita, no começo da cadeia de estornos. */
async function originOf(
  ctx: MutationCtx,
  document: Doc<"inventoryDocuments">
): Promise<Doc<"inventoryDocuments">> {
  const reversed = document.reversalOfDocumentId
    ? await ctx.db.get("inventoryDocuments", document.reversalOfDocumentId)
    : null;
  return reversed ? await originOf(ctx, reversed) : document;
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
 * Acerta o status de um pedido aprovado com o que saiu para ele. Chamado quando
 * uma transferência é ligada ao pedido ou estornada, e quando ele é encerrado
 * (`closed`).
 */
export async function settleRequest(
  ctx: MutationCtx,
  request: Request,
  options: { closed: boolean }
): Promise<Request["status"]> {
  if (request.status !== "approved" && request.status !== "fulfilled") return request.status;
  const now = Date.now();
  const shipments = await listShipments(ctx, request);
  const complete = isRequestFullySent(await loadRequestProgress(ctx, request));
  const status = complete || options.closed ? "fulfilled" : "approved";
  await ctx.db.patch("inventoryRequests", request._id, {
    status,
    closedAt: options.closed ? (request.closedAt ?? now) : undefined,
    fulfilledByDocumentId: complete ? shipments[shipments.length - 1]?._id : undefined,
    updatedAt: now,
  });
  return status;
}

/** Liga a transferência ao pedido e acerta o status dele. */
export async function addShipment(
  ctx: MutationCtx,
  request: Request,
  document: Doc<"inventoryDocuments">
): Promise<Request["status"]> {
  await ctx.db.patch("inventoryDocuments", document._id, {
    fulfillsRequestId: request._id,
    updatedAt: Date.now(),
  });
  return await settleRequest(ctx, request, { closed: false });
}

/**
 * Depois de um estorno: o pedido que a transferência atendia volta para a fila
 * do Estoque, se o que sobrou enviado não o completa. Estornar o estorno devolve
 * o envio, e o pedido acompanha.
 */
export async function settleRequestAfterReversal(
  ctx: MutationCtx,
  user: Doc<"users">,
  reversed: Doc<"inventoryDocuments">
): Promise<void> {
  const transfer = await originOf(ctx, reversed);
  if (transfer.type !== "transfer") return;
  const request = await requestOfDocument(ctx, transfer);
  if (!request) return;
  // O vínculo antigo mora no pedido e sai quando ele reabre: passa à transferência.
  if (!transfer.fulfillsRequestId) {
    await ctx.db.patch("inventoryDocuments", transfer._id, { fulfillsRequestId: request._id });
  }
  const status = await settleRequest(ctx, request, { closed: false });
  if (status === request.status) return;
  await logAudit(ctx, user, {
    action: status === "approved" ? "reopen" : "fulfill",
    tableName: "inventoryRequests",
    recordId: request._id,
    details:
      status === "approved"
        ? "Transferência estornada: o pedido volta para a fila de envio"
        : "Estorno desfeito: a transferência volta a valer",
  });
}
