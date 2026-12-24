import { isRequestFullySent } from "@rlpapp/shared/estoque/requests";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { forbidden } from "../../lib/accessErrors";
import { logAudit } from "../../lib/audit";
import {
  assertTechnicianProjectAccess,
  resolveProjectByIdentifier,
} from "../engineering/projects";
import { hasPermission } from "../../lib/rbac";
import { notify, plural } from "../notifications/notify";
import { findInventoryLocation } from "./locations";
import { loadRequestProgress, requestOfDocument } from "./requestShipments";
import { createAndPostConsumption, postInventoryDocument } from "./posting";
import { notFound, ruleViolation } from "../../lib/domainErrors";

export { resolveProjectByIdentifier };

export const MAX_INVENTORY_REQUEST_LINES = 20;

export function canReviewMaterialRequests(user: Doc<"users">): boolean {
  return hasPermission(user, "estoque.solicitacoes");
}

export function canFulfillMaterialRequests(user: Doc<"users">): boolean {
  return hasPermission(user, "estoque.write");
}

export async function requireAssignedProject(
  ctx: QueryCtx | MutationCtx,
  user: Doc<"users">,
  projectId: Id<"projects">
): Promise<Doc<"projects">> {
  return await assertTechnicianProjectAccess(ctx, user, projectId);
}

export async function getProjectMaterialBalance(
  ctx: QueryCtx | MutationCtx,
  projectId: Id<"projects">,
  materialId: Id<"materials">
): Promise<Doc<"inventoryBalances"> | null> {
  const location = await findInventoryLocation(ctx, projectId);
  if (!location) return null;
  return await ctx.db
    .query("inventoryBalances")
    .withIndex("by_location_material", (q) =>
      q.eq("locationId", location._id).eq("materialId", materialId)
    )
    .unique();
}

export async function consumeRemainingOnObra(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    projectId: Id<"projects">;
    materialId: Id<"materials">;
    notes?: string;
  }
): Promise<{ documentId: Id<"inventoryDocuments">; quantity: number }> {
  const balance = await getProjectMaterialBalance(
    ctx,
    input.projectId,
    input.materialId
  );
  if (!balance || balance.quantity <= 0) {
    throw ruleViolation("Este material já está zerado nesta obra");
  }
  const documentId = await createAndPostConsumption(ctx, user, {
    projectId: input.projectId,
    notes: input.notes,
    lines: [{ materialId: input.materialId, quantity: balance.quantity }],
  });
  return { documentId, quantity: balance.quantity };
}

export async function enrichRequest(
  ctx: QueryCtx,
  request: Doc<"inventoryRequests">
) {
  const [project, requester, reviewer, items] = await Promise.all([
    ctx.db.get("projects", request.projectId),
    ctx.db.get("users", request.requestedByUserId),
    request.reviewedByUserId
      ? ctx.db.get("users", request.reviewedByUserId)
      : null,
    loadRequestProgress(ctx, request),
  ]);

  const enrichedItems = await Promise.all(
    items.map(async (item) => {
      const material = await ctx.db.get("materials", item.materialId);
      return {
        _id: item._id,
        materialId: item.materialId,
        materialName: material?.name ?? "Material removido",
        variantLabel: material?.variantLabel ?? null,
        unit: item.unit ?? material?.unit ?? null,
        quantity: item.quantity,
        sentQuantity: item.sentQuantity,
        reason: item.reason,
        markedDepleted: item.markedDepleted,
      };
    })
  );

  return {
    _id: request._id,
    projectId: request.projectId,
    projectName: project?.name ?? "Obra removida",
    projectSlug: project?.slug ?? project?._id ?? request.projectId,
    status: request.status,
    notes: request.notes ?? null,
    requestedByUserId: request.requestedByUserId,
    requestedByName: requester?.name ?? "Usuário removido",
    reviewedByName: reviewer?.name ?? null,
    reviewedAt: request.reviewedAt ?? null,
    reviewNotes: request.reviewNotes ?? null,
    fulfilledByDocumentId: request.fulfilledByDocumentId ?? null,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    items: enrichedItems,
  };
}

export async function listRequestsByFilter(
  ctx: QueryCtx,
  args: {
    projectId?: Id<"projects">;
    status?: Doc<"inventoryRequests">["status"];
    requestedByUserId?: Id<"users">;
    limit?: number;
  }
): Promise<Doc<"inventoryRequests">[]> {
  const limit = args.limit ?? 100;

  if (args.projectId && args.status) {
    return await ctx.db
      .query("inventoryRequests")
      .withIndex("by_project_status", (q) =>
        q.eq("projectId", args.projectId!).eq("status", args.status!)
      )
      .order("desc")
      .take(limit);
  }
  if (args.projectId) {
    return await ctx.db
      .query("inventoryRequests")
      .withIndex("by_project", (q) => q.eq("projectId", args.projectId!))
      .order("desc")
      .take(limit);
  }
  if (args.requestedByUserId) {
    const rows = await ctx.db
      .query("inventoryRequests")
      .withIndex("by_requested_by", (q) =>
        q.eq("requestedByUserId", args.requestedByUserId!)
      )
      .order("desc")
      .take(limit);
    return args.status
      ? rows.filter((row) => row.status === args.status)
      : rows;
  }
  if (args.status) {
    return await ctx.db
      .query("inventoryRequests")
      .withIndex("by_status", (q) => q.eq("status", args.status!))
      .order("desc")
      .take(limit);
  }
  return await ctx.db.query("inventoryRequests").order("desc").take(limit);
}

/** Pedidos do filtro, cada um com itens e nomes resolvidos (`enrichRequest`). */
export async function listEnrichedRequests(
  ctx: QueryCtx,
  filter: Parameters<typeof listRequestsByFilter>[1]
) {
  const requests = await listRequestsByFilter(ctx, filter);
  return await Promise.all(requests.map((request) => enrichRequest(ctx, request)));
}

/**
 * Liga ao pedido aprovado uma transferência concluída para a mesma obra. Com
 * tudo enviado o pedido vira "Enviado"; se ainda falta algo, continua aprovado
 * (a tela mostra "Enviado em parte") e recebe as próximas transferências.
 */
export async function fulfillInventoryRequest(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    requestId: Id<"inventoryRequests">;
    documentId: Id<"inventoryDocuments">;
  }
): Promise<void> {
  if (!canFulfillMaterialRequests(user)) {
    throw forbidden("Apenas o Estoque pode registrar o envio");
  }
  const request = await ctx.db.get("inventoryRequests", input.requestId);
  if (!request) throw notFound("Pedido não encontrado");
  const document = await ctx.db.get("inventoryDocuments", input.documentId);
  if (!document) throw notFound("Movimentação não encontrada");
  const linkedRequest = await requestOfDocument(ctx, document);
  if (linkedRequest?._id === request._id && document.status === "posted") {
    return;
  }
  if (request.status === "fulfilled") {
    throw ruleViolation("Este pedido já foi enviado por completo");
  }
  if (request.status !== "approved") {
    throw ruleViolation("Só é possível enviar pedidos já aprovados");
  }
  if (linkedRequest && linkedRequest._id !== request._id) {
    throw ruleViolation("Esta transferência já atende outro pedido");
  }
  if (document.type !== "transfer") {
    throw ruleViolation("Vincule uma transferência para a obra");
  }
  if (document.projectId !== request.projectId) {
    throw ruleViolation("A transferência precisa ser da mesma obra do pedido");
  }
  if (document.status !== "posted") {
    throw ruleViolation("Conclua a transferência antes de marcar o pedido como enviado");
  }

  const [requestItems, documentItems] = await Promise.all([
    loadRequestProgress(ctx, request),
    ctx.db
      .query("inventoryDocumentItems")
      .withIndex("by_document", (q) => q.eq("documentId", input.documentId))
      .collect(),
  ]);
  const requestedMaterialIds = new Set(
    requestItems.map((item) => item.materialId)
  );
  const overlaps = documentItems.some((item) =>
    requestedMaterialIds.has(item.materialId)
  );
  if (!overlaps) {
    throw ruleViolation(
      "A transferência precisa incluir pelo menos um material do pedido"
    );
  }

  const now = Date.now();
  await ctx.db.patch("inventoryDocuments", document._id, {
    fulfillsRequestId: request._id,
    updatedAt: now,
  });
  const progress = await loadRequestProgress(ctx, request);
  const complete = isRequestFullySent(progress);
  await ctx.db.patch("inventoryRequests", request._id, {
    ...(complete
      ? { status: "fulfilled" as const, fulfilledByDocumentId: document._id }
      : {}),
    updatedAt: now,
  });
  await logAudit(ctx, user, {
    action: "fulfill",
    tableName: "inventoryRequests",
    recordId: input.requestId,
    details: complete ? undefined : "Envio parcial",
  });

  // N4: material a caminho, para quem pediu.
  const project = await ctx.db.get("projects", request.projectId);
  const projectName = project?.name ?? "Obra";
  await notify(
    ctx,
    [request.requestedByUserId],
    {
      kind: "N4",
      category: "pedidos",
      title: `Material a caminho · ${projectName}`,
      body: !complete
        ? "Parte do seu pedido saiu do estoque. O restante continua em aberto."
        : requestItems.length === 1
          ? "O item do seu pedido saiu do estoque."
          : `Os ${plural(requestItems.length, "item", "itens")} do seu pedido saíram do estoque.`,
      target: "estoque_obra",
      params: { requestId: input.requestId, projectId: request.projectId },
      projectId: request.projectId,
    },
    { actorId: user._id }
  );
}

/**
 * Conclui uma movimentação; com `requestId`, também a liga ao pedido de
 * material que ela atende (idempotente se a movimentação já foi
 * concluída).
 */
export async function postInventoryDocumentForRequest(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    documentId: Id<"inventoryDocuments">;
    requestId?: Id<"inventoryRequests">;
  }
): Promise<void> {
  if (input.requestId) {
    const document = await ctx.db.get(
      "inventoryDocuments",
      input.documentId
    );
    if (!document) throw notFound("Movimentação não encontrada");
    if (document.status !== "posted") {
      await postInventoryDocument(ctx, user, input.documentId);
    }
    await fulfillInventoryRequest(ctx, user, {
      requestId: input.requestId,
      documentId: input.documentId,
    });
    return;
  }
  await postInventoryDocument(ctx, user, input.documentId);
}

export async function sentAndConsumedByMaterial(
  ctx: QueryCtx,
  projectId: Id<"projects">
): Promise<{
  sent: Map<Id<"materials">, number>;
  consumed: Map<Id<"materials">, number>;
}> {
  const sent = new Map<Id<"materials">, number>();
  const consumed = new Map<Id<"materials">, number>();
  const location = await findInventoryLocation(ctx, projectId);
  if (!location) return { sent, consumed };

  const events = await ctx.db
    .query("inventoryEvents")
    .withIndex("by_location", (q) => q.eq("locationId", location._id))
    .collect();

  const documents = new Map<
    Id<"inventoryDocuments">,
    Doc<"inventoryDocuments"> | null
  >();
  const getDocument = async (documentId: Id<"inventoryDocuments">) => {
    if (!documents.has(documentId)) {
      documents.set(
        documentId,
        await ctx.db.get("inventoryDocuments", documentId)
      );
    }
    return documents.get(documentId) ?? null;
  };

  const add = (
    target: Map<Id<"materials">, number>,
    materialId: Id<"materials">,
    quantity: number
  ) => {
    target.set(materialId, (target.get(materialId) ?? 0) + quantity);
  };

  for (const event of events) {
    if (event.type === "in") {
      add(sent, event.materialId, event.quantityDelta);
      continue;
    }
    if (event.type === "adjustment") continue;

    const document = await getDocument(event.documentId);
    if (!document) continue;

    if (event.type === "out") {
      if (document.type === "consumption") {
        add(consumed, event.materialId, -event.quantityDelta);
      }
      continue;
    }

    if (event.type !== "reversal") continue;
    const original = document.reversalOfDocumentId
      ? await getDocument(document.reversalOfDocumentId)
      : null;
    if (original?.type === "transfer") {
      add(sent, event.materialId, event.quantityDelta);
    } else if (original?.type === "consumption") {
      add(consumed, event.materialId, -event.quantityDelta);
    }
  }

  return { sent, consumed };
}

/** Saldos da obra com o total enviado e consumido de cada material. */
export async function listProjectMaterialBalances(
  ctx: QueryCtx,
  user: Doc<"users">,
  projectId: Id<"projects">
) {
  await requireAssignedProject(ctx, user, projectId);
  const location = await findInventoryLocation(ctx, projectId);
  if (!location) return [];

  const [balances, totals] = await Promise.all([
    ctx.db
      .query("inventoryBalances")
      .withIndex("by_location", (q) => q.eq("locationId", location._id))
      .take(200),
    sentAndConsumedByMaterial(ctx, projectId),
  ]);

  const rows = await Promise.all(
    balances.map(async (balance) => {
      const material = await ctx.db.get("materials", balance.materialId);
      return {
        materialId: balance.materialId,
        materialName: material?.name ?? "Material removido",
        variantLabel: material?.variantLabel ?? null,
        unit: material?.unit ?? null,
        quantity: balance.quantity,
        sentQuantity: totals.sent.get(balance.materialId) ?? 0,
        consumedQuantity: totals.consumed.get(balance.materialId) ?? 0,
      };
    })
  );

  return rows.sort((a, b) => {
    if (a.quantity === 0 && b.quantity !== 0) return -1;
    if (a.quantity !== 0 && b.quantity === 0) return 1;
    return a.materialName.localeCompare(b.materialName, "pt-BR");
  });
}
