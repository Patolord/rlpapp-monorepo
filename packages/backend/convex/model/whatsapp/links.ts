import { canonicalBrazilianPhone } from "@rlpapp/shared/whatsapp/phone";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { forbidden } from "../../lib/accessErrors";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission } from "../../lib/rbac";
import { isProjectArchived } from "../engineering/projects";
import { findLinkByConversation } from "./match";

export type LinkConversationInput = {
  chatwootConversationId: number;
  chatwootInboxId?: number;
  chatwootContactId?: number;
  phone?: string;
  customerId?: Id<"customers">;
  projectId?: Id<"projects"> | null;
};

function phoneNormalizedOf(input: LinkConversationInput) {
  if (input.phone) return canonicalBrazilianPhone(input.phone) ?? undefined;
  return undefined;
}

export async function linkConversation(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: LinkConversationInput
) {
  const existing = await findLinkByConversation(ctx, input.chatwootConversationId);
  // A obra escolhida decide o cliente: vincular a obra de outro cliente troca o cliente também.
  let customerId = input.customerId ?? existing?.customerId;
  if ((input.projectId || existing?.projectId) && !hasPermission(user, "obras.read")) {
    throw forbidden("Vincular obra exige a permissão de ver obras.", "obras.read");
  }
  if (input.projectId) {
    const project = await ctx.db.get("projects", input.projectId);
    if (!project || isProjectArchived(project)) {
      throw notFound("Obra não encontrada");
    }
    customerId = project.customerId ?? customerId;
  }
  if (customerId) {
    const customer = await ctx.db.get("customers", customerId);
    if (!customer || customer.archivedAt) {
      throw notFound("Cliente não encontrado");
    }
  }

  const projectId =
    input.projectId === null ? undefined : (input.projectId ?? existing?.projectId);
  if (!customerId && !projectId) {
    throw ruleViolation("Escolha a obra (ou o cliente) a vincular à conversa.");
  }
  const now = Date.now();
  const fields = {
    chatwootConversationId: input.chatwootConversationId,
    chatwootInboxId: input.chatwootInboxId,
    chatwootContactId: input.chatwootContactId ?? existing?.chatwootContactId,
    phoneNormalized: phoneNormalizedOf(input) ?? existing?.phoneNormalized,
    customerId,
    projectId,
    linkedByUserId: user._id,
    updatedAt: now,
  };

  if (existing) {
    await ctx.db.replace("whatsappConversationLinks", existing._id, {
      ...fields,
      createdAt: existing.createdAt,
    });
    await logAudit(ctx, user, {
      action: "update",
      tableName: "whatsappConversationLinks",
      recordId: existing._id,
      entityLabel: `Conversa ${input.chatwootConversationId}`,
      details: projectId ? "Vínculo com obra atualizado" : "Vínculo com obra removido",
    });
    return existing._id;
  }

  const id = await ctx.db.insert("whatsappConversationLinks", {
    ...fields,
    createdAt: now,
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "whatsappConversationLinks",
    recordId: id,
    entityLabel: `Conversa ${input.chatwootConversationId}`,
    details: "Conversa do WhatsApp vinculada",
  });
  return id;
}

export async function unlinkConversation(
  ctx: MutationCtx,
  user: Doc<"users">,
  conversationId: number
) {
  const existing = await findLinkByConversation(ctx, conversationId);
  if (!existing) return null;
  if (existing.projectId && !hasPermission(user, "obras.read")) {
    throw forbidden("Desvincular obra exige a permissão de ver obras.", "obras.read");
  }
  await ctx.db.delete("whatsappConversationLinks", existing._id);
  await logAudit(ctx, user, {
    action: "delete",
    tableName: "whatsappConversationLinks",
    recordId: existing._id,
    entityLabel: `Conversa ${conversationId}`,
    details: "Vínculo do WhatsApp removido",
  });
  return existing._id;
}
