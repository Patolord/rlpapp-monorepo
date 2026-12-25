import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { getAgentTokenClaims } from "../../lib/agentTokens";
import { logAudit } from "../../lib/audit";
import { forbidden } from "../../lib/accessErrors";
import { ruleViolation } from "../../lib/domainErrors";
import { whatsappDraftTemplate } from "../../schema/whatsapp";
import { inboxScope, scopeAllowsInbox } from "./scope";

// Rascunho de resposta: o agente lê a conversa e deixa o texto pronto; quem
// atende a linha confere, muda se quiser e envia.

export const AGENT_CANNOT_SEND_MESSAGE =
  "Agente não fala com o cliente: salve um rascunho (whatsappDrafts:save) para uma pessoa conferir e enviar.";

// O limite de texto de uma mensagem do WhatsApp.
const CONTENT_MAX = 4096;
const NOTE_MAX = 500;
const LIST_LIMIT = 200;

export const replyDraftValidator = v.object({
  _id: v.id("whatsappReplyDrafts"),
  chatwootConversationId: v.number(),
  content: v.string(),
  template: v.union(whatsappDraftTemplate, v.null()),
  note: v.union(v.string(), v.null()),
  lastMessageId: v.union(v.number(), v.null()),
  agentName: v.union(v.string(), v.null()),
  createdAt: v.number(),
});
export type ReplyDraft = Infer<typeof replyDraftValidator>;

async function draftOf(ctx: QueryCtx, conversationId: number) {
  return await ctx.db
    .query("whatsappReplyDrafts")
    .withIndex("by_conversation", (q) => q.eq("chatwootConversationId", conversationId))
    .unique();
}

/** Os rascunhos da linha de quem pede; sem linha, nenhum. */
export async function listDrafts(ctx: QueryCtx, user: Doc<"users">): Promise<ReplyDraft[]> {
  const scope = inboxScope(user);
  if (scope.kind === "none") return [];
  const rows = await ctx.db
    .query("whatsappReplyDrafts")
    .withIndex("by_chatwootInboxId", (q) => q.eq("chatwootInboxId", scope.inboxId))
    .order("desc")
    .take(LIST_LIMIT);
  return await Promise.all(
    rows.map(async (row) => {
      const token = row.agentTokenId ? await ctx.db.get("agentTokens", row.agentTokenId) : null;
      return {
        _id: row._id,
        chatwootConversationId: row.chatwootConversationId,
        content: row.content,
        template: row.template ?? null,
        note: row.note ?? null,
        lastMessageId: row.lastMessageId ?? null,
        agentName: token?.name ?? null,
        createdAt: row.createdAt,
      };
    })
  );
}

/** Substitui o rascunho anterior da conversa. Quem chama já conferiu a linha no Chatwoot. */
export async function saveDraft(
  ctx: MutationCtx,
  user: Doc<"users">,
  input: Pick<
    Doc<"whatsappReplyDrafts">,
    "chatwootConversationId" | "chatwootInboxId" | "content" | "template" | "note" | "lastMessageId"
  >
) {
  const content = input.content.trim();
  if (!content) throw ruleViolation("Escreva o texto do rascunho.");
  if (content.length > CONTENT_MAX) {
    throw ruleViolation(`O rascunho passa de ${CONTENT_MAX} caracteres, o limite do WhatsApp.`);
  }
  const note = input.note?.trim() || undefined;
  if (note && note.length > NOTE_MAX) throw ruleViolation(`Observação: use até ${NOTE_MAX} caracteres`);
  const identity = await ctx.auth.getUserIdentity();
  const claims = identity && getAgentTokenClaims(identity);
  const agentTokenId = claims ? ctx.db.normalizeId("agentTokens", claims.tokenId) : null;
  const previous = await draftOf(ctx, input.chatwootConversationId);
  if (previous) await ctx.db.delete("whatsappReplyDrafts", previous._id);
  const draftId = await ctx.db.insert("whatsappReplyDrafts", {
    ...input,
    content,
    note,
    createdByUserId: user._id,
    agentTokenId: agentTokenId ?? undefined,
    createdAt: Date.now(),
  });
  await logAudit(ctx, user, {
    action: "create",
    tableName: "whatsappReplyDrafts",
    recordId: draftId,
    entityLabel: `Conversa ${input.chatwootConversationId}`,
    details: "Rascunho de resposta salvo",
  });
  return draftId;
}

/** Respondida a conversa, o rascunho já não serve; o salvo durante o envio (`before`) fica. */
export async function removeAnsweredDraft(
  ctx: MutationCtx,
  conversationId: number,
  before: number
): Promise<void> {
  const row = await draftOf(ctx, conversationId);
  if (row && row.createdAt <= before) await ctx.db.delete("whatsappReplyDrafts", row._id);
}

/** Pelo id: um rascunho mais novo na mesma conversa não é o que a pessoa viu. */
export async function discardDraft(
  ctx: MutationCtx,
  user: Doc<"users">,
  draftId: Id<"whatsappReplyDrafts">
): Promise<void> {
  const row = await ctx.db.get("whatsappReplyDrafts", draftId);
  if (!row) return;
  if (!scopeAllowsInbox(inboxScope(user), row.chatwootInboxId)) {
    throw forbidden("Esta conversa é de uma linha que você não atende.", "atendimentos.write");
  }
  await ctx.db.delete("whatsappReplyDrafts", row._id);
}
