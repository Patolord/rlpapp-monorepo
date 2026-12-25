import { canonicalBrazilianPhone } from "@rlpapp/shared/whatsapp/phone";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { logAudit } from "../../lib/audit";
import { forbidden } from "../../lib/accessErrors";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { hasPermission, requirePermission } from "../../lib/rbac";
import { isProjectArchived } from "../engineering/projects";
import { addCustomerContact } from "../contracts/customerContacts";
import { createCustomer } from "../contracts/customerRecords";
import { findContactForCustomer, findLinkByConversation } from "./match";

export type LinkConversationInput = {
  chatwootConversationId: number;
  chatwootInboxId?: number;
  chatwootContactId?: number;
  phone?: string;
  customerId?: Id<"customers">;
  budgetCardId?: Id<"budgetCards"> | null;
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
  const projectId = input.projectId === null ? undefined : (input.projectId ?? existing?.projectId);
  const budgetCardId =
    input.budgetCardId === null ? undefined : (input.budgetCardId ?? existing?.budgetCardId);
  if ((projectId || existing?.projectId) && !hasPermission(user, "obras.read")) {
    throw forbidden("Vincular obra exige a permissão de ver obras.", "obras.read");
  }
  if (budgetCardId || existing?.budgetCardId) requirePermission(user, "orcamentos.quadro.read");
  // Só o que está sendo escolhido agora é conferido: o que já estava no vínculo pode ter sido
  // arquivado ou excluído depois, e isso não pode impedir de desvincular o resto.
  const project = projectId ? await ctx.db.get("projects", projectId) : null;
  if (input.projectId && (!project || isProjectArchived(project))) {
    throw notFound("Obra não encontrada");
  }
  const card = budgetCardId ? await ctx.db.get("budgetCards", budgetCardId) : null;
  if (input.budgetCardId && !card) throw notFound("Orçamento não encontrado");
  if (card?.customerId && project?.customerId && card.customerId !== project.customerId) {
    throw ruleViolation("A obra e o orçamento pertencem a clientes diferentes.");
  }
  // Ao escolher uma obra ou um card, vale o cliente atual dele.
  const owner = project?.customerId ?? card?.customerId;
  if (
    input.customerId &&
    owner &&
    input.customerId !== owner &&
    !input.projectId &&
    !input.budgetCardId
  ) {
    throw ruleViolation("Desvincule a obra ou o orçamento antes de trocar de cliente.");
  }
  if (!owner && input.customerId && existing?.customerId !== input.customerId) {
    requirePermission(user, "cadastros.read");
  }
  const customerId = owner ?? input.customerId ?? existing?.customerId;
  if (customerId && customerId !== existing?.customerId) {
    const customer = await ctx.db.get("customers", customerId);
    if (!customer || customer.archivedAt || (!owner && !customer.active)) {
      throw notFound("Cliente não encontrado");
    }
  }
  if (!customerId && !projectId && !budgetCardId) {
    throw ruleViolation("Escolha a obra, o cliente ou o orçamento a vincular à conversa.");
  }
  const now = Date.now();
  const fields = {
    chatwootConversationId: input.chatwootConversationId,
    chatwootInboxId: input.chatwootInboxId,
    chatwootContactId: input.chatwootContactId ?? existing?.chatwootContactId,
    phoneNormalized: phoneNormalizedOf(input) ?? existing?.phoneNormalized,
    customerId,
    budgetCardId,
    projectId,
    // Trocar de orçamento volta a acompanhar; mexer na obra ou no cliente, não.
    followUpDismissedAt:
      budgetCardId === existing?.budgetCardId ? existing?.followUpDismissedAt : undefined,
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
      details: "Vínculo da conversa atualizado",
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
  if (existing.budgetCardId) requirePermission(user, "orcamentos.quadro.read");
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

/** Cadastro e vínculo são uma transação. Uma recusa não deixa um cliente ou contato pela metade. */
export async function registerContact(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: LinkConversationInput & {
    customerName?: string;
    expectedPhone: string;
    name: string;
    role?: string;
    email?: string;
  }
) {
  requirePermission(user, "cadastros.write");
  if (!input.phone) throw ruleViolation("O contato do Chatwoot não tem telefone.");
  if (input.phone !== input.expectedPhone) {
    throw ruleViolation("O telefone mudou. Reabra o painel antes de cadastrar o contato.");
  }
  const customerId =
    input.customerId ??
    (await createCustomer(ctx, user, {
      name: input.customerName ?? "",
    }));
  if (await findContactForCustomer(ctx, customerId, input.phone)) {
    throw ruleViolation("Este telefone já está cadastrado. Edite o contato existente.");
  }
  await addCustomerContact(ctx, user, {
    customerId,
    name: input.name,
    role: input.role,
    email: input.email,
    phone: input.phone,
  });
  await linkConversation(ctx, user, { ...input, customerId });
  return customerId;
}
