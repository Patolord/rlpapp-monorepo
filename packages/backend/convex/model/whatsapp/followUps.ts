import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { forbidden } from "../../lib/accessErrors";
import { logAudit } from "../../lib/audit";
import { notFound, ruleViolation } from "../../lib/domainErrors";
import { requirePermission } from "../../lib/rbac";
import { type ChatwootConversation, getConversation, listContactConversations } from "./client";
import { findLinkByConversation } from "./match";
import { isChatwootNotFound } from "./request";
import { inboxScope, scopeAllowsInbox } from "./scope";

// Propostas para retomar: orçamento concluído, ligado a uma conversa que ficou
// parada depois da última mensagem da RLP.

const DAY_MS = 86_400_000;
export const FOLLOW_UP_AFTER_DAYS = 3;
const MAX_FOLLOW_UPS = 40;
// Uma consulta ao Chatwoot por proposta, poucas ao mesmo tempo.
const CHATWOOT_BATCH = 20;
const LINK_SCAN_LIMIT = 1000;

export const proposalLinkValidator = v.object({
  linkConversationId: v.number(),
  chatwootContactId: v.union(v.number(), v.null()),
  budgetCardId: v.id("budgetCards"),
  title: v.string(),
  prcNumber: v.union(v.string(), v.null()),
  customerName: v.union(v.string(), v.null()),
});
export type ProposalLink = Infer<typeof proposalLinkValidator>;

export const followUpValidator = v.object({
  ...proposalLinkValidator.fields,
  /** A conversa mais recente do contato na linha: é nela que se retoma. */
  chatwootConversationId: v.number(),
  contactName: v.union(v.string(), v.null()),
  contactPhone: v.union(v.string(), v.null()),
  lastMessage: v.union(v.string(), v.null()),
  lastActivityAt: v.number(),
  /** Falso fora das 24 h: só sai modelo aprovado. */
  canReply: v.boolean(),
});
export type FollowUp = Infer<typeof followUpValidator>;

/** Conversas da linha de quem pede ligadas a um orçamento concluído, uma por orçamento. */
export async function listProposalLinks(
  ctx: QueryCtx,
  user: Doc<"users">
): Promise<{ proposals: ProposalLink[]; truncated: boolean }> {
  requirePermission(user, "orcamentos.quadro.read");
  const scope = inboxScope(user);
  if (scope.kind === "none") return { proposals: [], truncated: false };
  const links = await ctx.db
    .query("whatsappConversationLinks")
    .withIndex("by_chatwootInboxId", (q) => q.eq("chatwootInboxId", scope.inboxId))
    .order("desc")
    .take(LINK_SCAN_LIMIT);
  const seen = new Set<string>();
  const proposals: ProposalLink[] = [];
  for (const link of links) {
    if (!link.budgetCardId || seen.has(link.budgetCardId)) continue;
    seen.add(link.budgetCardId);
    const card = await ctx.db.get("budgetCards", link.budgetCardId);
    if (card?.stage !== "concluido" || link.followUpDismissedAt !== undefined) continue;
    const customer = card.customerId ? await ctx.db.get("customers", card.customerId) : null;
    proposals.push({
      linkConversationId: link.chatwootConversationId,
      chatwootContactId: link.chatwootContactId ?? null,
      budgetCardId: card._id,
      title: card.title,
      prcNumber: card.prcNumber ?? null,
      customerName: customer?.name ?? card.client ?? null,
    });
  }
  return { proposals, truncated: links.length === LINK_SCAN_LIMIT };
}

/**
 * O cliente pode ter voltado em outra conversa depois de a primeira ser
 * resolvida. Contato ou conversa apagados no Chatwoot não derrubam a lista.
 */
async function latestConversation(
  link: ProposalLink,
  inboxId: number
): Promise<ChatwootConversation | null> {
  try {
    if (link.chatwootContactId === null) return await getConversation(link.linkConversationId);
    const rows = await listContactConversations(link.chatwootContactId);
    return rows.find((row) => row.inboxId === inboxId) ?? null;
  } catch (error) {
    if (isChatwootNotFound(error)) return null;
    throw error;
  }
}

/**
 * As paradas há FOLLOW_UP_AFTER_DAYS ou mais, da parada há menos tempo para a
 * mais antiga. `truncated`: encheu a lista antes de conferir todas.
 */
export async function quietProposals(
  links: ProposalLink[],
  inboxId: number,
  now: number
): Promise<{ proposals: FollowUp[]; truncated: boolean }> {
  const proposals: FollowUp[] = [];
  let checked = 0;
  while (checked < links.length && proposals.length < MAX_FOLLOW_UPS) {
    const batch = links.slice(checked, checked + CHATWOOT_BATCH);
    proposals.push(...(await quietBatch(batch, inboxId, now)));
    checked += batch.length;
  }
  proposals.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  return { proposals, truncated: checked < links.length };
}

async function quietBatch(
  links: ProposalLink[],
  inboxId: number,
  now: number
): Promise<FollowUp[]> {
  const rows = await Promise.all(
    links.map(async (link): Promise<FollowUp | null> => {
      const conversation = await latestConversation(link, inboxId);
      const last = conversation?.lastMessage;
      const at = last?.createdAt ?? conversation?.lastActivityAt;
      // Quem escreveu por último foi o cliente: isso é resposta devida, não retomada.
      if (!conversation || !at || last?.messageType === "incoming") return null;
      if (now - at < FOLLOW_UP_AFTER_DAYS * DAY_MS) return null;
      return {
        ...link,
        chatwootConversationId: conversation.id,
        contactName: conversation.sender.name,
        contactPhone: conversation.sender.phoneNumber,
        lastMessage: last?.content ?? null,
        lastActivityAt: at,
        canReply: conversation.canReply,
      };
    })
  );
  return rows.filter((row): row is FollowUp => row !== null);
}

export async function dismissFollowUp(
  ctx: MutationCtx,
  user: Doc<"users">,
  { linkConversationId, budgetCardId }: { linkConversationId: number; budgetCardId: Id<"budgetCards"> }
): Promise<void> {
  requirePermission(user, "orcamentos.quadro.read");
  const link = await findLinkByConversation(ctx, linkConversationId);
  if (!link?.budgetCardId) throw notFound("Esta conversa não está ligada a um orçamento");
  if (!scopeAllowsInbox(inboxScope(user), link.chatwootInboxId ?? null)) {
    throw forbidden("Esta conversa é de uma linha que você não atende.", "atendimentos.write");
  }
  if (link.budgetCardId !== budgetCardId) {
    throw ruleViolation("Esta conversa agora está ligada a outro orçamento. Atualize a lista.");
  }
  await ctx.db.patch("whatsappConversationLinks", link._id, { followUpDismissedAt: Date.now() });
  await logAudit(ctx, user, {
    action: "update",
    tableName: "whatsappConversationLinks",
    recordId: link._id,
    entityLabel: `Conversa ${linkConversationId}`,
    details: "Proposta tirada da lista de retomar contato",
  });
}
