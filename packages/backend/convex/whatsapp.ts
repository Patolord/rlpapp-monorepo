import { type Infer, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { type ActionCtx, internalMutation, internalQuery } from "./_generated/server";
import { logAudit } from "./lib/audit";
import { requirePersonInAction } from "./lib/agentTokens";
import { ruleViolation } from "./lib/domainErrors";
import {
  adminReadAction,
  atendimentosContactAction,
  atendimentosMarkReadAction,
  atendimentosQuery,
  atendimentosReadAction,
  atendimentosWriteAction,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { appErrorData } from "@rlpapp/shared/errors";
import { changedRows, markOf, marksOf, parseMarks } from "@rlpapp/shared/whatsapp/changes";
import {
  listInboxes,
  listMessages,
  listMessagesSince,
  markConversationSeen,
  sendMessage,
  updateChatwootContact,
} from "./model/whatsapp/client";
import { chatwootConfig } from "./model/whatsapp/request";
import { getConversationContext, searchProjects } from "./model/whatsapp/context";
import { AGENT_CANNOT_SEND_MESSAGE, removeAnsweredDraft } from "./model/whatsapp/replyDrafts";
import { linkConversation, registerContact, unlinkConversation } from "./model/whatsapp/links";
import {
  listDirectContactIds,
  markDirect,
  setContactDirect,
} from "./model/whatsapp/directContacts";
import { conversationMetrics, conversationMetricsSince, noMetrics } from "./model/whatsapp/metrics";
import { firstPageSince, scopedConversationPages } from "./model/whatsapp/conversations";
import {
  type InboxScope,
  inboxScope,
  requireConversationInScope,
  requireInbox,
  scopeOf,
  scopedContact,
  scopedConversation,
  scopeAllowsInbox,
} from "./model/whatsapp/scope";
import {
  sendableTemplates,
  sendTemplate,
  templateListValidator,
} from "./model/whatsapp/templates";
import {
  conversationContextValidator,
  conversationStatusFilterValidator,
  inboxListResultValidator,
  conversationChangesValidator,
  conversationListResultValidator,
  messageChangesValidator,
  messagesResultValidator,
  metricsChangesValidator,
  metricsResultValidator,
  projectOptionValidator,
  chatwootInboxValidator,
  chatwootMessageValidator,
  chatwootSenderValidator,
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
  returns: v.union(
    v.object({ kind: v.literal("inbox"), inboxId: v.number() }),
    v.object({ kind: v.literal("none"), message: v.string() })
  ),
  handler: async (ctx) => inboxScope(await requireUser(ctx)),
});

// Configurações → Usuários lista todas as linhas para escolher a de cada pessoa.
// Nenhuma conversa é retornada aqui.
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
    const base = { sendEnabled: config.sendEnabled };
    if (!config.configured) {
      return { ...base, configured: false, message: notConfiguredMessage(), inboxes: [] };
    }
    try {
      const scope = await scopeOf(ctx);
      if (scope.kind === "none") {
        return { ...base, configured: true, message: scope.message, inboxes: [] };
      }
      const inboxes = (await listInboxes()).filter((inbox) => scopeAllowsInbox(scope, inbox.id));
      return {
        ...base,
        configured: true,
        message: inboxes.length === 0 ? "A linha do seu cadastro não existe mais no Chatwoot." : null,
        inboxes,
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

const conversationListArgs = {
  status: v.optional(conversationStatusFilterValidator),
  search: v.optional(v.string()),
  pages: v.optional(v.number()),
};

export const listAccountConversations = atendimentosReadAction({
  args: conversationListArgs,
  returns: conversationListResultValidator,
  handler: async (ctx, args): Promise<Infer<typeof conversationListResultValidator>> => {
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
      const [result, directIds] = await Promise.all([
        scopedConversationPages(scope, args),
        ctx.runQuery(internal.whatsapp.directContactIds, {}),
      ]);
      return { configured: true, message: scope.kind === "none" ? scope.message : null, ...result, conversations: markDirect(result.conversations, directIds) };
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

/**
 * A lista para o polling da tela. `known` são as marcas do que ela mostra
 * (`marksOf`) e `tag`, a da resposta anterior. Devolve null quando nada mudou;
 * senão, a lista na ordem, com só o id nas conversas que a tela já tem.
 */
export const pollConversations = atendimentosReadAction({
  args: { ...conversationListArgs, known: v.string(), tag: v.optional(v.string()) },
  returns: v.union(conversationChangesValidator, v.null()),
  handler: async (
    ctx,
    { known, tag, ...args }
  ): Promise<Infer<typeof conversationChangesValidator> | null> => {
    if (!chatwootConfig().configured) {
      const message = notConfiguredMessage();
      return { configured: false, message, hasMore: false, conversations: [], tag: null };
    }
    try {
      const scope = await scopeOf(ctx);
      const [etag, knownDirect] = (tag ?? "").split(" ");
      const directIds = await ctx.runQuery(internal.whatsapp.directContactIds, {});
      const direct = markOf(directIds);
      const page = await firstPageSince(scope, args, knownDirect === direct ? etag : undefined);
      if (page === null) return null;
      const { hasMore } = page.found;
      const conversations = markDirect(page.found.conversations, directIds);
      const nextTag = page.etag && `${page.etag} ${direct}`;
      const message = scope.kind === "none" ? scope.message : null;
      const same = message === null && marksOf(conversations, hasMore) === known;
      if (same && (nextTag === null || nextTag === tag)) return null;
      return {
        configured: true,
        message,
        hasMore,
        conversations: changedRows(conversations, known),
        tag: nextTag,
      };
    } catch (error) {
      const message = chatwootFailureMessage(error, "Não foi possível listar as conversas.");
      return { configured: true, message, hasMore: false, conversations: [], tag: null };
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

/**
 * As mensagens mais recentes para o polling da conversa aberta: só as novas ou
 * mudadas (entrega, leitura, edição, exclusão) em relação às marcas `known`;
 * null quando não há nenhuma.
 */
export const pollMessages = atendimentosReadAction({
  args: { conversationId: v.number(), known: v.string(), tag: v.optional(v.string()) },
  returns: v.union(messageChangesValidator, v.null()),
  handler: async (ctx, args): Promise<Infer<typeof messageChangesValidator> | null> => {
    const empty = { messages: [], hasOlder: false, tag: null };
    if (!chatwootConfig().configured) {
      return { configured: false, message: notConfiguredMessage(), ...empty };
    }
    try {
      await requireConversationInScope(await scopeOf(ctx), args.conversationId);
      const { page, etag } = await listMessagesSince(args.conversationId, args.tag);
      if (page === null) return null;
      const known = parseMarks(args.known);
      const messages = page.messages.filter((row) => !known.has(markOf(row)));
      if (messages.length === 0 && (etag === null || etag === args.tag)) return null;
      return { configured: true, message: null, messages, hasOlder: page.hasOlder, tag: etag };
    } catch (error) {
      const message = chatwootFailureMessage(error, "Não foi possível carregar as mensagens.");
      return { configured: true, message, ...empty };
    }
  },
});

export const sendAccountMessage = atendimentosWriteAction({
  args: { conversationId: v.number(), content: v.string() },
  returns: chatwootMessageValidator,
  handler: async (ctx, args) => {
    await requirePersonInAction(ctx, AGENT_CANNOT_SEND_MESSAGE);
    const content = args.content.trim();
    if (!content) {
      throw ruleViolation("Escreva a mensagem antes de enviar.");
    }
    await requireConversationInScope(await scopeOf(ctx), args.conversationId);
    const startedAt = Date.now();
    const sent = await sendMessage(args.conversationId, content);
    await ctx.runMutation(internal.whatsapp.recordSent, {
      conversationId: args.conversationId,
      messageId: sent.id,
      length: content.length,
      startedAt,
    });
    return sent;
  },
});

async function templateInbox(ctx: ActionCtx, conversationId: number): Promise<number> {
  const { inboxId } = await scopedConversation(await scopeOf(ctx), conversationId);
  if (inboxId === null) throw ruleViolation("O Chatwoot não informou a linha desta conversa.");
  return inboxId;
}

/** Modelos aprovados pela Meta para a linha da conversa (fora das 24 h só eles saem). */
export const listMessageTemplates = atendimentosReadAction({
  args: { conversationId: v.number() },
  returns: templateListValidator,
  handler: async (ctx, args) =>
    await sendableTemplates(await templateInbox(ctx, args.conversationId)),
});

export const sendTemplateMessage = atendimentosWriteAction({
  args: {
    conversationId: v.number(),
    name: v.string(),
    language: v.string(),
    version: v.string(),
    values: v.record(v.string(), v.string()),
  },
  returns: chatwootMessageValidator,
  handler: async (ctx, args) => {
    await requirePersonInAction(ctx, AGENT_CANNOT_SEND_MESSAGE);
    const startedAt = Date.now();
    const sent = await sendTemplate({
      ...args,
      inboxId: await templateInbox(ctx, args.conversationId),
    });
    await ctx.runMutation(internal.whatsapp.recordSent, {
      conversationId: args.conversationId,
      messageId: sent.id,
      length: sent.content?.length ?? 0,
      startedAt,
      templateName: args.name,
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
  args: {
    conversationId: v.number(),
    messageId: v.number(),
    length: v.number(),
    /** Quando o envio começou. */
    startedAt: v.number(),
    templateName: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    await removeAnsweredDraft(ctx, args.conversationId, args.startedAt);
    await logAudit(ctx, user, {
      action: "create",
      tableName: "whatsappMessages",
      recordId: `${args.conversationId}:${args.messageId}`,
      entityLabel: `Conversa ${args.conversationId}`,
      details: args.templateName
        ? `Modelo "${args.templateName}" enviado pelo WhatsApp`
        : `Resposta enviada pelo WhatsApp (${args.length} caracteres)`,
      source: "chatwoot",
    });
    return null;
  },
});

type Metrics = Infer<typeof metricsResultValidator>;

/** Lê os indicadores da linha de quem pede; sem linha ou com falha, os zerados com o motivo. */
async function lineMetrics<T>(
  ctx: ActionCtx,
  read: (inboxId: number, directIds: number[]) => Promise<T>
): Promise<{ read: T } | { failed: Metrics }> {
  if (!chatwootConfig().configured) return { failed: noMetrics(false, notConfiguredMessage()) };
  try {
    const scope = await scopeOf(ctx);
    if (scope.kind === "none") return { failed: noMetrics(true, scope.message) };
    const directIds: number[] = await ctx.runQuery(internal.whatsapp.directContactIds, {});
    return { read: await read(scope.inboxId, directIds) };
  } catch (error) {
    const message = chatwootFailureMessage(error, "Não foi possível carregar as métricas.");
    return { failed: noMetrics(true, message) };
  }
}

export const getMetrics = atendimentosReadAction({
  args: {},
  returns: metricsResultValidator,
  handler: async (ctx): Promise<Metrics> => {
    const result = await lineMetrics(ctx, conversationMetrics);
    return "failed" in result ? result.failed : { configured: true, message: null, ...result.read };
  },
});

/** Os indicadores para o polling da tela: null quando nada mudou desde a resposta de `tag`. */
export const pollMetrics = atendimentosReadAction({
  args: { tag: v.optional(v.string()) },
  returns: v.union(metricsChangesValidator, v.null()),
  handler: async (ctx, args): Promise<Infer<typeof metricsChangesValidator> | null> => {
    const result = await lineMetrics(ctx, (inboxId, directIds) =>
      conversationMetricsSince(inboxId, directIds, args.tag)
    );
    if ("failed" in result) return { ...result.failed, tag: null };
    if (result.read === null) return null;
    return { configured: true, message: null, ...result.read.metrics, tag: result.read.tag };
  },
});

const contactFields = {
  chatwootConversationId: v.number(),
  chatwootInboxId: v.optional(v.number()),
  chatwootContactId: v.optional(v.number()),
  phone: v.optional(v.string()),
};

const panelValidator = conversationContextValidator.extend({ sender: chatwootSenderValidator });

export const getContext = atendimentosReadAction({
  args: { chatwootConversationId: v.number() },
  returns: panelValidator,
  handler: async (ctx, args): Promise<Infer<typeof panelValidator>> => {
    const scope: InboxScope = await scopeOf(ctx);
    requireInbox(scope);
    const { sender, inboxId } = await scopedConversation(scope, args.chatwootConversationId);
    const context = await ctx.runQuery(internal.whatsapp.readContext, {
      ...args,
      chatwootInboxId: inboxId ?? undefined,
      chatwootContactId: sender.id ?? undefined,
      phone: sender.phoneNumber ?? undefined,
      viewerInboxId: scope.inboxId,
    });
    return { ...context, sender };
  },
});

export const readContext = internalQuery({
  args: { ...contactFields, viewerInboxId: v.number() },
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
  budgetCardId: v.optional(v.union(v.id("budgetCards"), v.null())),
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

const registrationFields = {
  expectedPhone: v.string(),
  customerId: v.optional(v.id("customers")),
  customerName: v.optional(v.string()),
  name: v.string(),
  email: v.optional(v.string()),
  role: v.optional(v.string()),
};

export const registerCustomerContact = atendimentosWriteAction({
  args: { chatwootConversationId: v.number(), ...registrationFields },
  returns: v.id("customers"),
  handler: async (ctx, args): Promise<Id<"customers">> => {
    const contact = await scopedContact(await scopeOf(ctx), args.chatwootConversationId);
    return await ctx.runMutation(internal.whatsapp.saveCustomerContact, { ...args, ...contact });
  },
});

export const saveCustomerContact = internalMutation({
  args: { ...contactFields, ...registrationFields },
  returns: v.id("customers"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    return await registerContact(ctx, user, args);
  },
});

export const editChatwootContact = atendimentosContactAction({
  args: {
    chatwootConversationId: v.number(),
    expectedContactId: v.number(),
    name: v.string(),
    email: v.string(),
    company: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    if (!args.name.trim()) throw ruleViolation("Informe o nome do contato.");
    const contact = await scopedContact(await scopeOf(ctx), args.chatwootConversationId);
    if (contact.chatwootContactId !== args.expectedContactId) {
      throw ruleViolation("O contato da conversa mudou. Reabra o painel e tente novamente.");
    }
    await updateChatwootContact(contact.chatwootContactId, args);
    await ctx.runMutation(internal.whatsapp.recordContactEdit, {
      conversationId: args.chatwootConversationId,
      contactId: contact.chatwootContactId,
    });
    return null;
  },
});

export const recordContactEdit = internalMutation({
  args: { conversationId: v.number(), contactId: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await logAudit(ctx, await requireUser(ctx), {
      action: "update",
      tableName: "chatwootContacts",
      recordId: String(args.contactId),
      entityLabel: `Conversa ${args.conversationId}`,
      details: "Contato atualizado no Chatwoot",
      source: "chatwoot",
    });
    return null;
  },
});

/** Contatos marcados como "Direto". */
export const directContactIds = internalQuery({
  args: {},
  returns: v.array(v.number()),
  handler: async (ctx) => await listDirectContactIds(ctx),
});

/** "Direto": família, equipe e quem fala sem protocolo. Vale para o contato em todas as linhas. */
export const setDirect = atendimentosWriteAction({
  args: { chatwootConversationId: v.number(), direct: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const contact = await scopedContact(await scopeOf(ctx), args.chatwootConversationId);
    if (contact.chatwootContactId === undefined) {
      throw ruleViolation("A conversa não tem contato no Chatwoot.");
    }
    return await ctx.runMutation(internal.whatsapp.saveDirect, {
      chatwootContactId: contact.chatwootContactId,
      direct: args.direct,
    });
  },
});

export const saveDirect = internalMutation({
  args: { chatwootContactId: v.number(), direct: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    await setContactDirect(ctx, user, args);
    return null;
  },
});
