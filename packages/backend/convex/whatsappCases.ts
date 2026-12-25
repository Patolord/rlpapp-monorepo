import { appErrorData } from "@rlpapp/shared/errors";
import { caseClosedMessage, caseOpenedMessage } from "@rlpapp/shared/whatsapp/cases";
import { markOf } from "@rlpapp/shared/whatsapp/changes";
import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { requirePersonInAction } from "./lib/agentTokens";
import { ruleViolation } from "./lib/domainErrors";
import {
  atendimentosQuery,
  atendimentosReadAction,
  atendimentosWriteAction,
  requirePermission,
  requireUser,
} from "./lib/rbac";
import { notifyOverdueCases } from "./model/whatsapp/caseNotices";
import {
  caseDetailValidator,
  caseRowValidator,
  conversationCases,
  getCaseDetail,
  listAssignees,
  listCases,
  listMyCases,
  loadCase,
  protocolOf,
  requireRecordRecipient,
} from "./model/whatsapp/caseQueries";
import { belongsToCase, caseConversationScope } from "./model/whatsapp/caseConversations";
import {
  closeCase,
  createCaseOrder,
  openCase,
  recordCaseEvent,
  reopenCase,
  transferCase,
  updateCase,
} from "./model/whatsapp/cases";
import {
  type ChatwootConversation,
  emailTranscript,
  getConversation,
  listContactConversations,
  sendMessage,
} from "./model/whatsapp/client";
import { AGENT_CANNOT_SEND_MESSAGE } from "./model/whatsapp/replyDrafts";
import { chatwootConfig } from "./model/whatsapp/request";
import { scopeAllowsInbox, scopedConversation, scopeOf } from "./model/whatsapp/scope";
import { serviceOrderType } from "./schema/serviceOrders";
import { whatsappCaseStatus } from "./schema/whatsapp";

// Atendimentos com protocolo. Abrir, encerrar e enviar por email passam por
// actions porque falam com o Chatwoot; quem pode mexer é conferido na mutation.

const caseId = v.id("whatsappCases");
/** Aviso ao usuário: a mudança valeu, mas a mensagem ao cliente não saiu. */
const warning = v.union(v.string(), v.null());

// ---------------------------------------------------------------------------
// Leitura
// ---------------------------------------------------------------------------

export const list = atendimentosQuery({
  args: { status: whatsappCaseStatus },
  returns: v.object({ cases: v.array(caseRowValidator), truncated: v.boolean() }),
  handler: async (ctx, args) => await listCases(ctx, ctx.user, args.status),
});

/** Os que estão com quem pede: a aba "Comigo" e o contador de vencidos. */
export const listMine = atendimentosQuery({
  args: {},
  returns: v.object({ cases: v.array(caseRowValidator), truncated: v.boolean() }),
  handler: async (ctx) => await listMyCases(ctx, ctx.user),
});

export const get = atendimentosQuery({
  args: { caseId },
  returns: v.union(caseDetailValidator, v.null()),
  handler: async (ctx, args) => await getCaseDetail(ctx, ctx.user, args.caseId),
});

export const assignees = atendimentosQuery({
  args: {},
  returns: v.array(
    v.object({ _id: v.id("users"), name: v.string(), hasEmail: v.boolean() })
  ),
  handler: async (ctx) => await listAssignees(ctx),
});

const conversationCasesValidator = v.object({
  current: v.union(caseDetailValidator, v.null()),
  previous: v.array(caseDetailValidator),
});

async function casesOfConversation(
  ctx: ActionCtx,
  chatwootConversationId: number
): Promise<Infer<typeof conversationCasesValidator>> {
  const { inboxId, sender } = await scopedConversation(await scopeOf(ctx), chatwootConversationId);
  return await ctx.runQuery(internal.whatsappCases.readOfConversation, {
    chatwootConversationId,
    chatwootInboxId: inboxId ?? undefined,
    chatwootContactId: sender.id ?? undefined,
  });
}

/** O atendimento em aberto e os anteriores de uma conversa, para quem atende a linha. */
export const ofConversation = atendimentosReadAction({
  args: { chatwootConversationId: v.number() },
  returns: conversationCasesValidator,
  handler: async (ctx, args) => await casesOfConversation(ctx, args.chatwootConversationId),
});

/** O mesmo para o polling da tela: null quando `known` (`markOf`) mostra que nada mudou. */
export const pollOfConversation = atendimentosReadAction({
  args: { chatwootConversationId: v.number(), known: v.string() },
  returns: v.union(conversationCasesValidator, v.null()),
  handler: async (ctx, args): Promise<Infer<typeof conversationCasesValidator> | null> => {
    const cases = await casesOfConversation(ctx, args.chatwootConversationId);
    return markOf(cases) === args.known ? null : cases;
  },
});

const threadFields = {
  chatwootConversationId: v.number(),
  chatwootInboxId: v.optional(v.number()),
  chatwootContactId: v.optional(v.number()),
};

export const readOfConversation = internalQuery({
  args: threadFields,
  returns: conversationCasesValidator,
  handler: async (ctx, args) => {
    requirePermission(await requireUser(ctx), "atendimentos.read");
    return await conversationCases(ctx, args);
  },
});

// ---------------------------------------------------------------------------
// Mudanças
// ---------------------------------------------------------------------------

const period = v.object({ from: v.number(), to: v.union(v.number(), v.null()) });

export const target = internalQuery({
  args: { caseId },
  returns: v.union(
    v.object({
      ...threadFields,
      conversations: v.object({
        origin: v.number(),
        period,
        otherOrigins: v.array(v.number()),
        otherPeriods: v.array(period),
      }),
    }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("whatsappCases", args.caseId);
    if (!row) return null;
    const { chatwootConversationId, chatwootInboxId, chatwootContactId } = row;
    return {
      chatwootConversationId,
      chatwootInboxId,
      chatwootContactId,
      conversations: await caseConversationScope(ctx, row),
    };
  },
});

/** O atendimento e se quem pede atende a linha dele. */
async function lineOf(ctx: ActionCtx, id: Id<"whatsappCases">) {
  const thread = await ctx.runQuery(internal.whatsappCases.target, { caseId: id });
  if (!thread) return { lineAllowed: false, thread };
  return {
    lineAllowed: scopeAllowsInbox(await scopeOf(ctx), thread.chatwootInboxId ?? null),
    thread,
  };
}

type Thread = NonNullable<Awaited<ReturnType<typeof lineOf>>["thread"]>;

/** As conversas do contato na linha, da mais recente para a mais antiga. */
async function lineConversations(thread: Thread): Promise<ChatwootConversation[]> {
  const origin = thread.chatwootConversationId;
  if (thread.chatwootContactId === undefined) return [await getConversation(origin)];
  const all = await listContactConversations(thread.chatwootContactId);
  const rows = all.filter(
    (row) => row.inboxId === (thread.chatwootInboxId ?? null)
  );
  return rows.length > 0 ? rows : [await getConversation(origin)];
}

/** A pessoa precisa atender a linha, e o WhatsApp precisa aceitar texto livre agora. */
function requireCanMessage(conversation: { canReply: boolean }) {
  if (!chatwootConfig().sendEnabled) {
    throw ruleViolation("O envio pelo WhatsApp está desligado neste ambiente.");
  }
  if (!conversation.canReply) {
    throw ruleViolation(
      "Passaram 24 horas da última mensagem do cliente: o WhatsApp só aceita modelo aprovado. Desmarque o aviso ao cliente."
    );
  }
}

async function tellCustomer(
  ctx: ActionCtx,
  input: { caseId: Id<"whatsappCases">; conversationId: number; content: string }
): Promise<string | null> {
  try {
    const startedAt = Date.now();
    const sent = await sendMessage(input.conversationId, input.content);
    await ctx.runMutation(internal.whatsapp.recordSent, {
      conversationId: input.conversationId,
      messageId: sent.id,
      length: input.content.length,
      startedAt,
    });
    await ctx.runMutation(internal.whatsappCases.recordDelivery, {
      caseId: input.caseId,
      kind: "customer_notified",
    });
    return null;
  } catch (error) {
    const reason = appErrorData(error)?.message ?? "Falha ao falar com o Chatwoot.";
    return `A mensagem ao cliente não saiu. ${reason}`;
  }
}

async function writer(ctx: MutationCtx, id: Id<"whatsappCases">) {
  const user = await requireUser(ctx);
  requirePermission(user, "atendimentos.write");
  return { user, row: await loadCase(ctx, user, id) };
}

const openFields = {
  subject: v.string(),
  summary: v.optional(v.string()),
  assigneeId: v.id("users"),
  dueAt: v.number(),
};
const openedValidator = v.object({ caseId, protocol: v.string() });

export const open = atendimentosWriteAction({
  args: { chatwootConversationId: v.number(), ...openFields, notifyCustomer: v.boolean() },
  returns: v.object({ ...openedValidator.fields, warning }),
  handler: async (
    ctx,
    { notifyCustomer, ...args }
  ): Promise<Infer<typeof openedValidator> & { warning: string | null }> => {
    if (notifyCustomer) await requirePersonInAction(ctx, AGENT_CANNOT_SEND_MESSAGE);
    const conversation = await scopedConversation(await scopeOf(ctx), args.chatwootConversationId);
    if (notifyCustomer) requireCanMessage(conversation);
    const opened = await ctx.runMutation(internal.whatsappCases.saveOpen, {
      ...args,
      chatwootInboxId: conversation.inboxId ?? undefined,
      chatwootContactId: conversation.sender.id ?? undefined,
      contactName: conversation.sender.name ?? undefined,
      contactPhone: conversation.sender.phoneNumber ?? undefined,
    });
    const failed = notifyCustomer
      ? await tellCustomer(ctx, {
          caseId: opened.caseId,
          conversationId: args.chatwootConversationId,
          content: caseOpenedMessage(opened.protocol),
        })
      : null;
    return { ...opened, warning: failed };
  },
});

export const saveOpen = internalMutation({
  args: {
    ...threadFields,
    contactName: v.optional(v.string()),
    contactPhone: v.optional(v.string()),
    ...openFields,
  },
  returns: openedValidator,
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    requirePermission(user, "atendimentos.write");
    return await openCase(ctx, user, args);
  },
});

const transferFields = { caseId, assigneeId: v.id("users"), note: v.string() };

export const transfer = atendimentosWriteAction({
  args: transferFields,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    return await ctx.runMutation(internal.whatsappCases.saveTransfer, args);
  },
});

export const saveTransfer = internalMutation({
  args: transferFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args.caseId);
    await transferCase(ctx, user, row, args);
    return null;
  },
});

const updateFields = {
  caseId,
  subject: v.string(),
  summary: v.optional(v.string()),
  dueAt: v.number(),
};

export const update = atendimentosWriteAction({
  args: updateFields,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    return await ctx.runMutation(internal.whatsappCases.saveUpdate, args);
  },
});

export const saveUpdate = internalMutation({
  args: updateFields,
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args.caseId);
    await updateCase(ctx, user, row, args);
    return null;
  },
});

export const close = atendimentosWriteAction({
  args: { caseId, resolution: v.string(), notifyCustomer: v.boolean() },
  returns: v.object({ warning }),
  handler: async (ctx, args): Promise<{ warning: string | null }> => {
    if (args.notifyCustomer) await requirePersonInAction(ctx, AGENT_CANNOT_SEND_MESSAGE);
    const { lineAllowed, thread } = await lineOf(ctx, args.caseId);
    let conversation: ChatwootConversation | undefined;
    if (args.notifyCustomer && thread) {
      if (!lineAllowed) {
        throw ruleViolation("Só quem atende a linha pode avisar o cliente. Desmarque o aviso.");
      }
      // O cliente pode ter voltado em outra conversa: a resposta vai na mais recente.
      conversation = (await lineConversations(thread))[0];
      if (conversation) requireCanMessage(conversation);
    }
    const protocol: string = await ctx.runMutation(internal.whatsappCases.saveClose, {
      caseId: args.caseId,
      resolution: args.resolution,
    });
    const failed = conversation
      ? await tellCustomer(ctx, {
          caseId: args.caseId,
          conversationId: conversation.id,
          content: caseClosedMessage(protocol, args.resolution.trim()),
        })
      : null;
    return { warning: failed };
  },
});

export const saveClose = internalMutation({
  args: { caseId, resolution: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args.caseId);
    await closeCase(ctx, user, row, args.resolution);
    return protocolOf(row);
  },
});

export const reopen = atendimentosWriteAction({
  args: { caseId, dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    return await ctx.runMutation(internal.whatsappCases.saveReopen, args);
  },
});

export const saveReopen = internalMutation({
  args: { caseId, dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args.caseId);
    await reopenCase(ctx, user, row, args.dueAt);
    return null;
  },
});

const orderFields = {
  caseId,
  type: serviceOrderType,
  customerId: v.id("customers"),
  siteId: v.optional(v.id("maintenanceSites")),
  address: v.optional(v.string()),
  description: v.optional(v.string()),
  technicianId: v.optional(v.id("users")),
  scheduledFor: v.number(),
  formId: v.optional(v.id("serviceOrderForms")),
};

/** Abre a visita na agenda da manutenção. Exige também `ordens.write`. */
export const createServiceOrder = atendimentosWriteAction({
  args: orderFields,
  returns: v.id("serviceOrders"),
  handler: async (ctx, args): Promise<Id<"serviceOrders">> => {
    return await ctx.runMutation(internal.whatsappCases.saveServiceOrder, args);
  },
});

export const saveServiceOrder = internalMutation({
  args: orderFields,
  returns: v.id("serviceOrders"),
  handler: async (ctx, { caseId: id, ...order }) => {
    const { user, row } = await writer(ctx, id);
    requirePermission(user, "ordens.write");
    return await createCaseOrder(ctx, user, row, order);
  },
});

/**
 * Registro interno por email: só para alguém da equipe, nunca um endereço
 * digitado. O Chatwoot manda cada conversa inteira, sem as notas
 * internas; as de outros protocolos do mesmo contato ficam de fora.
 */
const MAX_TRANSCRIPTS = 5;

export const emailConversation = atendimentosWriteAction({
  args: { caseId, recipientId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    await requirePersonInAction(ctx, AGENT_CANNOT_SEND_MESSAGE);
    const { lineAllowed, thread } = await lineOf(ctx, args.caseId);
    if (!lineAllowed || !thread) {
      throw ruleViolation("Só quem atende a linha pode enviar a conversa por email.");
    }
    if (!chatwootConfig().sendEnabled) {
      throw ruleViolation("O envio pelo Chatwoot está desligado neste ambiente.");
    }
    const { email, name } = await ctx.runQuery(internal.whatsappCases.recordRecipient, {
      userId: args.recipientId,
    });
    // Um email por conversa, na ordem em que aconteceram.
    const conversations = (await lineConversations(thread))
      .filter((row) => belongsToCase(thread.conversations, row))
      .slice(0, MAX_TRANSCRIPTS)
      .reverse();
    for (const conversation of conversations) await emailTranscript(conversation.id, email);
    return await ctx.runMutation(internal.whatsappCases.recordDelivery, {
      caseId: args.caseId,
      kind: "emailed",
      note: name,
    });
  },
});

export const recordRecipient = internalQuery({
  args: { userId: v.id("users") },
  returns: v.object({ email: v.string(), name: v.string() }),
  handler: async (ctx, args) => {
    requirePermission(await requireUser(ctx), "atendimentos.write");
    return await requireRecordRecipient(ctx, args.userId);
  },
});

/** Registra o que já saiu. Só as actions acima chamam, depois de conferir a linha. */
export const recordDelivery = internalMutation({
  args: {
    caseId,
    kind: v.union(v.literal("customer_notified"), v.literal("emailed")),
    note: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args.caseId);
    await recordCaseEvent(ctx, user, row, { kind: args.kind, note: args.note });
    return null;
  },
});

/** Cron: avisa os prazos que venceram desde a última passada. */
export const notifyOverdue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await notifyOverdueCases(ctx),
});
