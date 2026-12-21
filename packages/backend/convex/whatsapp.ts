import { type Infer, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { type ActionCtx, internalMutation, internalQuery } from "./_generated/server";
import { logAudit } from "./lib/audit";
import { ruleViolation } from "./lib/domainErrors";
import {
  adminReadAction,
  atendimentosMarkReadAction,
  atendimentosQuery,
  atendimentosReadAction,
  atendimentosWriteAction,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { appErrorData } from "@rlpapp/shared/errors";
import {
  chatwootConfig,
  listInboxes,
  listMessages,
  markConversationSeen,
  sendMessage,
} from "./model/whatsapp/client";
import { getConversationContext, searchProjects } from "./model/whatsapp/context";
import { linkConversation, unlinkConversation } from "./model/whatsapp/links";
import { conversationMetrics } from "./model/whatsapp/metrics";
import { scopedConversationPages } from "./model/whatsapp/conversations";
import {
  type InboxScope,
  inboxViewer,
  requireConversationInScope,
  resolveInboxScope,
  scopedContact,
  scopeAllowsInbox,
} from "./model/whatsapp/scope";
import {
  conversationContextValidator,
  conversationStatusFilterValidator,
  inboxListResultValidator,
  conversationListResultValidator,
  messagesResultValidator,
  metricsResultValidator,
  projectOptionValidator,
  chatwootInboxValidator,
  chatwootMessageValidator,
} from "./model/whatsapp/validators";

function notConfiguredMessage() {
  return "Chatwoot não configurado neste ambiente. Defina CHATWOOT_API_TOKEN no Convex.";
}

function chatwootFailureMessage(error: unknown, fallback: string) {
  const data = appErrorData(error);
  if (data?.code === "CHATWOOT_NOT_CONFIGURED") return notConfiguredMessage();
  if (data?.message) return data.message;
  return fallback;
}

export const viewer = internalQuery({
  args: {},
  returns: v.object({
    email: v.union(v.string(), v.null()),
    allInboxes: v.boolean(),
    inboxId: v.optional(v.number()),
  }),
  handler: async (ctx) => inboxViewer(await requireUser(ctx)),
});

async function scopeOf(ctx: ActionCtx): Promise<InboxScope> {
  return await resolveInboxScope(await ctx.runQuery(internal.whatsapp.viewer, {}));
}

// Configurações → Usuários precisa listar as opções mesmo quando o administrador
// restringiu o próprio atendimento. Nenhuma conversa é retornada aqui.
export const listInboxOptions = adminReadAction({
  args: {},
  returns: v.array(chatwootInboxValidator),
  handler: async () => await listInboxes(),
});

export const listAccountInboxes = atendimentosReadAction({
  args: {},
  returns: inboxListResultValidator,
  handler: async (ctx) => {
    const config = chatwootConfig();
    const base = { sendEnabled: config.sendEnabled, allInboxes: false };
    if (!config.configured) {
      return { ...base, configured: false, message: notConfiguredMessage(), inboxes: [] };
    }
    try {
      const [scope, inboxes] = await Promise.all([scopeOf(ctx), listInboxes()]);
      return {
        ...base,
        configured: true,
        message: scope.kind === "none" ? scope.message : null,
        allInboxes: scope.kind === "all",
        inboxes: inboxes.filter((inbox) => scopeAllowsInbox(scope, inbox.id)),
      };
    } catch (error) {
      return {
        ...base,
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível listar as linhas."),
        inboxes: [],
      };
    }
  },
});

export const listAccountConversations = atendimentosReadAction({
  args: {
    inboxId: v.optional(v.number()),
    status: v.optional(conversationStatusFilterValidator),
    search: v.optional(v.string()),
    pages: v.optional(v.number()),
  },
  returns: conversationListResultValidator,
  handler: async (ctx, args) => {
    const config = chatwootConfig();
    if (!config.configured) {
      return {
        configured: false,
        message: notConfiguredMessage(),
        conversations: [],
        hasMore: false,
        meta: { mineCount: null, unassignedCount: null, assignedCount: null, allCount: null },
      };
    }
    try {
      const scope = await scopeOf(ctx);
      const result = await scopedConversationPages(scope, args);
      return { configured: true, message: scope.kind === "none" ? scope.message : null, ...result };
    } catch (error) {
      return {
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível listar as conversas."),
        conversations: [],
        hasMore: false,
        meta: { mineCount: null, unassignedCount: null, assignedCount: null, allCount: null },
      };
    }
  },
});

export const listAccountMessages = atendimentosReadAction({
  args: { conversationId: v.number(), before: v.optional(v.number()) },
  returns: messagesResultValidator,
  handler: async (ctx, args) => {
    const config = chatwootConfig();
    if (!config.configured) {
      return {
        configured: false,
        message: notConfiguredMessage(),
        messages: [],
        hasOlder: false,
      };
    }
    try {
      await requireConversationInScope(await scopeOf(ctx), args.conversationId);
      const result = await listMessages(args.conversationId, args.before);
      return { configured: true, message: null, ...result };
    } catch (error) {
      return {
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível carregar as mensagens."),
        messages: [],
        hasOlder: false,
      };
    }
  },
});

export const sendAccountMessage = atendimentosWriteAction({
  args: { conversationId: v.number(), content: v.string() },
  returns: chatwootMessageValidator,
  handler: async (ctx, args) => {
    const content = args.content.trim();
    if (!content) {
      throw ruleViolation("Escreva a mensagem antes de enviar.");
    }
    await requireConversationInScope(await scopeOf(ctx), args.conversationId);
    const sent = await sendMessage(args.conversationId, content);
    await ctx.runMutation(internal.whatsapp.recordSent, {
      conversationId: args.conversationId,
      messageId: sent.id,
      length: content.length,
    });
    return sent;
  },
});

/** Abrir a conversa no rlpapp zera o "não lidas" dela no Chatwoot. */
export const markAccountConversationRead = atendimentosMarkReadAction({
  args: { conversationId: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    await requireConversationInScope(await scopeOf(ctx), args.conversationId);
    return await markConversationSeen(args.conversationId);
  },
});

/**
 * No Chatwoot toda resposta sai como o dono do token; a auditoria guarda quem
 * do rlpapp enviou.
 */
export const recordSent = internalMutation({
  args: { conversationId: v.number(), messageId: v.number(), length: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await logAudit(ctx, user, {
      action: "create",
      tableName: "whatsappMessages",
      recordId: `${args.conversationId}:${args.messageId}`,
      entityLabel: `Conversa ${args.conversationId}`,
      details: `Resposta enviada pelo WhatsApp (${args.length} caracteres)`,
      source: "chatwoot",
    });
    return null;
  },
});

export const getMetrics = atendimentosReadAction({
  args: {},
  returns: metricsResultValidator,
  handler: async (ctx) => {
    const config = chatwootConfig();
    if (!config.configured) {
      return {
        configured: false,
        message: notConfiguredMessage(),
        openCount: 0,
        waitingCount: 0,
        pendingCount: 0,
        byInbox: [],
        partial: false,
      };
    }
    try {
      const scope = await scopeOf(ctx);
      if (scope.kind === "none") {
        return {
          configured: true,
          message: scope.message,
          openCount: 0,
          waitingCount: 0,
          pendingCount: 0,
          byInbox: [],
          partial: false,
        };
      }
      const { openCount, waitingCount, pendingCount, byInbox, partial } =
        await conversationMetrics(scope.kind === "all" ? null : scope.inboxIds);
      return {
        configured: true,
        message: null,
        openCount,
        waitingCount,
        pendingCount,
        byInbox,
        partial,
      };
    } catch (error) {
      return {
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível carregar as métricas."),
        openCount: 0,
        waitingCount: 0,
        pendingCount: 0,
        byInbox: [],
        partial: false,
      };
    }
  },
});

const contactFields = {
  chatwootConversationId: v.number(),
  chatwootInboxId: v.optional(v.number()),
  chatwootContactId: v.optional(v.number()),
  phone: v.optional(v.string()),
};

export const getContext = atendimentosReadAction({
  args: { chatwootConversationId: v.number() },
  returns: conversationContextValidator,
  handler: async (ctx, args): Promise<Infer<typeof conversationContextValidator>> => {
    const scope = await scopeOf(ctx);
    const contact = await scopedContact(scope, args.chatwootConversationId);
    return await ctx.runQuery(internal.whatsapp.readContext, {
      ...contact,
      allowedInboxIds: scope.kind === "inboxes" ? scope.inboxIds : null,
    });
  },
});

export const readContext = internalQuery({
  args: { ...contactFields, allowedInboxIds: v.union(v.array(v.number()), v.null()) },
  returns: conversationContextValidator,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.read");
    return await getConversationContext(ctx, user, args);
  },
});

export const searchObras = atendimentosQuery({
  args: { search: v.string() },
  returns: v.array(projectOptionValidator),
  handler: async (ctx, args) => {
    return await searchProjects(ctx, ctx.user, args.search);
  },
});

const linkFields = {
  customerId: v.optional(v.id("customers")),
  projectId: v.optional(v.union(v.id("projects"), v.null())),
};

export const link = atendimentosWriteAction({
  args: { chatwootConversationId: v.number(), ...linkFields },
  returns: v.id("whatsappConversationLinks"),
  handler: async (ctx, args): Promise<Id<"whatsappConversationLinks">> => {
    const contact = await scopedContact(await scopeOf(ctx), args.chatwootConversationId);
    return await ctx.runMutation(internal.whatsapp.saveLink, { ...args, ...contact });
  },
});

export const saveLink = internalMutation({
  args: { ...contactFields, ...linkFields },
  returns: v.id("whatsappConversationLinks"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    return await linkConversation(ctx, user, args);
  },
});

export const unlink = atendimentosWriteAction({
  args: { chatwootConversationId: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    await requireConversationInScope(await scopeOf(ctx), args.chatwootConversationId);
    return await ctx.runMutation(internal.whatsapp.removeLink, args);
  },
});

export const removeLink = internalMutation({
  args: { chatwootConversationId: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    await unlinkConversation(ctx, user, args.chatwootConversationId);
    return null;
  },
});
