import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { alreadyExists, notFound, ruleViolation } from "../../lib/domainErrors";
import { assertValidPdfUpload } from "../engineering/documents";
import { cleanSharePointUrl } from "./purchaseOrderRules";

/**
 * O PDF de uma OC: um arquivo no storage ou o link do SharePoint. Um mesmo
 * arquivo pode estar em mais de uma OC (o PDF que cobre duas obras), então
 * ele só sai do storage quando nenhuma OC aponta mais para ele.
 */

/** Um upload sem OC só é descartável enquanto é recente (o anexo falhou agora). */
const DISCARDABLE_UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Apaga o arquivo do storage se nenhuma OC o usa mais. Chame depois de tirar a
 * referência da OC (patch ou delete), na mesma mutação.
 */
export async function releasePurchaseOrderPdf(
  ctx: MutationCtx,
  fileId: Id<"_storage"> | undefined
): Promise<void> {
  if (!fileId) return;
  const stillUsed = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_pdfFileId", (q) => q.eq("pdfFileId", fileId))
    .first();
  if (stillUsed) return;
  // Por garantia: um arquivo que outro módulo também usa não sai do storage.
  if (await otherStorageOwner(ctx, fileId)) return;
  await ctx.storage.delete(fileId);
}

/**
 * Quem, fora das OCs, usa este arquivo do storage: um documento da obra, uma
 * planta ou o arquivo de um levantamento. Cada um apaga o arquivo pelas suas
 * regras, então a OC não divide arquivo com eles.
 */
export async function otherStorageOwner(
  ctx: QueryCtx,
  storageId: Id<"_storage">
): Promise<string | null> {
  const document = await ctx.db
    .query("projectDocuments")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (document) return `o documento "${document.name}" da obra`;
  const plan = await ctx.db
    .query("takeoffWorkspaceFiles")
    .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
    .first();
  if (plan) return `a planta "${plan.fileName}" de um levantamento`;
  const workspace = await ctx.db
    .query("takeoffWorkspaces")
    .withIndex("by_project_storage", (q) => q.eq("projectStorageId", storageId))
    .first();
  if (workspace) return `o arquivo do levantamento "${workspace.name}"`;
  return null;
}

/**
 * Anexa (ou troca) o PDF da OC: um arquivo enviado ao storage ou o link do
 * SharePoint. `null` remove; o arquivo substituído sai do storage se nenhuma
 * outra OC o usa.
 */
export async function setPurchaseOrderPdf(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: {
    purchaseOrderId: Id<"purchaseOrders">;
    storageId?: Id<"_storage"> | null;
    sharePointUrl?: string | null;
  }
): Promise<void> {
  const order = await ctx.db.get("purchaseOrders", input.purchaseOrderId);
  if (!order) throw notFound("OC não encontrada");
  const patch: Partial<Doc<"purchaseOrders">> = {
    updatedAt: Date.now(),
    updatedByUserId: user._id,
  };
  if (input.storageId !== undefined) {
    if (input.storageId) {
      await assertValidPdfUpload(ctx, input.storageId);
      const owner = await otherStorageOwner(ctx, input.storageId);
      if (owner) throw alreadyExists(`Este arquivo é ${owner}: envie o PDF da OC à parte`);
    }
    patch.pdfFileId = input.storageId ?? undefined;
  }
  if (input.sharePointUrl !== undefined) {
    patch.pdfSharePointUrl = cleanSharePointUrl(input.sharePointUrl);
  }
  await ctx.db.patch("purchaseOrders", order._id, patch);
  if (input.storageId !== undefined && order.pdfFileId !== input.storageId) {
    await releasePurchaseOrderPdf(ctx, order.pdfFileId);
  }
  await logAudit(ctx, user, {
    action: "update",
    tableName: "purchaseOrders",
    recordId: order._id,
    entityLabel: `OC ${order.number}`,
    details: "PDF da OC atualizado",
  });
}

/**
 * Apaga um PDF recém-enviado cujo anexo à OC falhou (`setPdf` recusado, OC
 * excluída no meio do caminho), para o arquivo não ficar no storage para
 * sempre. Mesmo padrão de `projectDocuments:discardUpload`: nunca apaga o PDF
 * de uma OC, e só apaga um upload recente, para não servir de borracha para
 * arquivos antigos de outras telas. Já apagado é sucesso. Não muda nenhuma
 * OC, então não gera auditoria.
 */
export async function discardPurchaseOrderPdfUpload(
  ctx: MutationCtx,
  storageId: Id<"_storage">
): Promise<void> {
  const referenced = await ctx.db
    .query("purchaseOrders")
    .withIndex("by_pdfFileId", (q) => q.eq("pdfFileId", storageId))
    .first();
  if (referenced) throw ruleViolation(`Este arquivo é o PDF da OC ${referenced.number}`);
  const document = await ctx.db
    .query("projectDocuments")
    .withIndex("by_storage", (q) => q.eq("storageId", storageId))
    .first();
  if (document) throw ruleViolation(`Este arquivo é o documento "${document.name}" da obra`);
  const plan = await ctx.db
    .query("takeoffWorkspaceFiles")
    .withIndex("by_storage_id", (q) => q.eq("storageId", storageId))
    .first();
  if (plan) throw ruleViolation(`Este arquivo é a planta "${plan.fileName}" de um levantamento`);
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) return;
  if (Date.now() - metadata._creationTime > DISCARDABLE_UPLOAD_MAX_AGE_MS) {
    throw ruleViolation("Só um PDF enviado agora, ainda sem OC, pode ser descartado");
  }
  await ctx.storage.delete(storageId);
}
