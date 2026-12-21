import { v } from "convex/values";
import {
  atendimentosMutation,
  atendimentosQuery,
  atendimentosReadAction,
  atendimentosWriteAction,
} from "./lib/rbac";
import { appErrorData } from "@rlpapp/shared/errors";
import {
  chatwootConfig,
  chatwootError,
  listInboxes,
  listMessages,
  sendMessage,
} from "./model/whatsapp/client";
import { getConversationContext, searchProjects } from "./model/whatsapp/context";
import { linkConversation, unlinkConversation } from "./model/whatsapp/links";
import { conversationMetrics } from "./model/whatsapp/metrics";
import { conversationPages } from "./model/whatsapp/conversations";
import {
  conversationContextValidator,
  inboxListResultValidator,
  conversationListResultValidator,
  messagesResultValidator,
  metricsResultValidator,
  projectOptionValidator,
  statusResultValidator,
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

export const getStatus = atendimentosReadAction({
  args: {},
  returns: statusResultValidator,
  handler: async () => {
    const config = chatwootConfig();
    return {
      configured: config.configured,
      message: config.configured ? null : notConfiguredMessage(),
      baseUrl: config.baseUrl,
      accountId: config.accountId,
    };
  },
});

export const listAccountInboxes = atendimentosReadAction({
  args: {},
  returns: inboxListResultValidator,
  handler: async () => {
    const config = chatwootConfig();
    if (!config.configured) {
      return { configured: false, message: notConfiguredMessage(), inboxes: [] };
    }
    try {
      const inboxes = await listInboxes();
      return { configured: true, message: null, inboxes };
    } catch (error) {
      return {
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível listar as caixas de entrada."),
        inboxes: [],
      };
    }
  },
});

export const listAccountConversations = atendimentosReadAction({
  args: {
    inboxId: v.optional(v.number()),
    status: v.optional(v.string()),
    search: v.optional(v.string()),
    pages: v.optional(v.number()),
  },
  returns: conversationListResultValidator,
  handler: async (_ctx, args) => {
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
      const result = await conversationPages(args);
      return { configured: true, message: null, ...result };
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
  handler: async (_ctx, args) => {
    const config = chatwootConfig();
    if (!config.configured) {
      return {
        configured: false,
        message: notConfiguredMessage(),
        conversation: null,
        messages: [],
        hasOlder: false,
      };
    }
    try {
      const result = await listMessages(args.conversationId, args.before);
      return { configured: true, message: null, ...result };
    } catch (error) {
      return {
        configured: true,
        message: chatwootFailureMessage(error, "Não foi possível carregar as mensagens."),
        conversation: null,
        messages: [],
        hasOlder: false,
      };
    }
  },
});

export const sendAccountMessage = atendimentosWriteAction({
  args: { conversationId: v.number(), content: v.string() },
  returns: chatwootMessageValidator,
  handler: async (_ctx, args) => {
    const content = args.content.trim();
    if (!content) {
      throw chatwootError("CHATWOOT_ERROR", "Escreva a mensagem antes de enviar.");
    }
    return await sendMessage(args.conversationId, content);
  },
});

export const getMetrics = atendimentosReadAction({
  args: {},
  returns: metricsResultValidator,
  handler: async () => {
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
      const { openCount, waitingCount, pendingCount, byInbox, partial } =
        await conversationMetrics();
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

export const getContext = atendimentosQuery({
  args: {
    chatwootConversationId: v.number(),
    chatwootContactId: v.optional(v.number()),
    phone: v.optional(v.string()),
  },
  returns: conversationContextValidator,
  handler: async (ctx, args) => {
    return await getConversationContext(ctx, ctx.user, args);
  },
});

export const searchObras = atendimentosQuery({
  args: { search: v.string() },
  returns: v.array(projectOptionValidator),
  handler: async (ctx, args) => {
    return await searchProjects(ctx, args.search);
  },
});

export const link = atendimentosMutation({
  args: {
    chatwootConversationId: v.number(),
    chatwootContactId: v.optional(v.number()),
    phone: v.optional(v.string()),
    customerId: v.optional(v.id("customers")),
    projectId: v.optional(v.union(v.id("projects"), v.null())),
  },
  returns: v.id("whatsappConversationLinks"),
  handler: async (ctx, args) => {
    return await linkConversation(ctx, ctx.user, args);
  },
});

export const unlink = atendimentosMutation({
  args: { chatwootConversationId: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await unlinkConversation(ctx, ctx.user, args.chatwootConversationId);
    return null;
  },
});