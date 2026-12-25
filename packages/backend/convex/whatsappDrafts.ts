import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { ruleViolation } from "./lib/domainErrors";
import {
  atendimentosQuery,
  atendimentosWriteAction,
  atendimentosWriteMutation,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import {
  discardDraft,
  listDrafts,
  replyDraftValidator,
  saveDraft,
} from "./model/whatsapp/replyDrafts";
import { scopedConversation, scopeOf } from "./model/whatsapp/scope";
import { previewTemplate } from "./model/whatsapp/templates";
import { whatsappDraftTemplate } from "./schema/whatsapp";

/** Rascunhos de resposta à espera de uma pessoa, na linha de quem pede. */
export const list = atendimentosQuery({
  args: {},
  returns: v.array(replyDraftValidator),
  handler: async (ctx) => await listDrafts(ctx, ctx.user),
});

const draftId = v.id("whatsappReplyDrafts");
const note = v.optional(v.string());

/**
 * Deixa uma resposta pronta, sem enviar: `content` com o cliente dentro das
 * 24 h, `template` (modelo aprovado e campos) fora delas.
 */
export const save = atendimentosWriteAction({
  args: {
    chatwootConversationId: v.number(),
    content: v.optional(v.string()),
    template: v.optional(whatsappDraftTemplate),
    note,
    /** A mensagem mais nova que o autor leu; sem ela, vale a última da conversa. */
    lastMessageId: v.optional(v.number()),
  },
  returns: draftId,
  handler: async (ctx, args): Promise<Id<"whatsappReplyDrafts">> => {
    const conversation = await scopedConversation(await scopeOf(ctx), args.chatwootConversationId);
    if (conversation.inboxId === null) {
      throw ruleViolation("O Chatwoot não informou a linha desta conversa.");
    }
    if ((args.content === undefined) === (args.template === undefined)) {
      throw ruleViolation("Informe o texto ou o modelo do rascunho, só um dos dois.");
    }
    if (!args.template && !conversation.canReply) {
      throw ruleViolation(
        "Passaram 24 horas da última mensagem do cliente: o WhatsApp só aceita modelo aprovado. Use `template` (whatsapp:listMessageTemplates)."
      );
    }
    const content = args.template
      ? await previewTemplate(conversation.inboxId, args.template)
      : (args.content ?? "");
    return await ctx.runMutation(internal.whatsappDrafts.store, {
      chatwootConversationId: args.chatwootConversationId,
      chatwootInboxId: conversation.inboxId,
      content,
      template: args.template,
      note: args.note,
      lastMessageId: args.lastMessageId ?? conversation.lastMessage?.id,
    });
  },
});

export const store = internalMutation({
  args: {
    chatwootConversationId: v.number(),
    chatwootInboxId: v.number(),
    content: v.string(),
    template: v.optional(whatsappDraftTemplate),
    note,
    lastMessageId: v.optional(v.number()),
  },
  returns: draftId,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    return await saveDraft(ctx, user, args);
  },
});

export const discard = atendimentosWriteMutation({
  args: { draftId },
  returns: v.null(),
  handler: async (ctx, args) => {
    await discardDraft(ctx, ctx.user, args.draftId);
    return null;
  },
});
