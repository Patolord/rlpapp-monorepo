import { appErrorData } from "@rlpapp/shared/errors";
import { caseClosedMessage, caseOpenedMessage } from "@rlpapp/shared/whatsapp/cases";
import { type Infer, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { type ActionCtx, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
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
  loadCase,
  protocolOf,
  requireRecordRecipient,
} from "./model/whatsapp/caseQueries";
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
  chatwootConfig,
  emailTranscript,
  getConversation,
  listContactConversations,
  sendMessage,
} from "./model/whatsapp/client";
import { scopeAllowsInbox, scopedConversation, scopeOf } from "./model/whatsapp/scope";
import { serviceOrderType } from "./schema/serviceOrders";
import { whatsappCaseStatus } from "./schema/whatsapp";

// Atendimentos com protocolo. As mudanças são actions porque só o Chatwoot sabe
// quem atende cada linha: a action confirma e passa `lineAllowed` à mutation.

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

/** O atendimento em aberto e os anteriores de uma conversa, para quem atende a linha. */
export const ofConversation = atendimentosReadAction({
  args: { chatwootConversationId: v.number() },
  returns: conversationCasesValidator,
  handler: async (ctx, args): Promise<Infer<typeof conversationCasesValidator>> => {
    const { inboxId, sender } = await scopedConversation(
      await scopeOf(ctx),
      args.chatwootConversationId
    );
    return await ctx.runQuery(internal.whatsappCases.readOfConversation, {
      ...args,
      chatwootInboxId: inboxId ?? undefined,
      chatwootContactId: sender.id ?? undefined,
    });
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

export const target = internalQuery({
  args: { caseId },
  returns: v.union(
    v.object({ ...threadFields, createdAt: v.number() }),
    v.null()
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("whatsappCases", args.caseId);
    if (!row) return null;
    const { chatwootConversationId, chatwootInboxId, chatwootContactId, createdAt } = row;
    return { chatwootConversationId, chatwootInboxId, chatwootContactId, createdAt };
  },
});

/**
 * Confere a linha. Com o Chatwoot fora do ar vale `false`, e a mutation ainda
 * aceita o responsável e quem abriu, que não dependem dele.
 */
async function lineOf(ctx: ActionCtx, id: Id<"whatsappCases">) {
  const found = await ctx.runQuery(internal.whatsappCases.target, { caseId: id });
  if (!found) return { lineAllowed: false, thread: null };
  let lineAllowed = false;
  try {
    lineAllowed = scopeAllowsInbox(await scopeOf(ctx), found.chatwootInboxId ?? null);
  } catch {
    lineAllowed = false;
  }
  return { lineAllowed, thread: found };
}

type Thread = NonNullable<Awaited<ReturnType<typeof lineOf>>["thread"]>;

/**
 * As conversas do atendimento, da mais recente para a mais antiga: a de origem
 * e as que o cliente abriu depois na mesma linha.
 */
async function conversationsOf(thread: Thread): Promise<ChatwootConversation[]> {
  const origin = thread.chatwootConversationId;
  if (thread.chatwootContactId === undefined) return [await getConversation(origin)];
  const all = await listContactConversations(thread.chatwootContactId);
  const rows = all.filter(
    (row) =>
      row.inboxId === (thread.chatwootInboxId ?? null) &&
      (row.id === origin || (row.lastActivityAt ?? 0) >= thread.createdAt)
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
    const sent = await sendMessage(input.conversationId, input.content);
    await ctx.runMutation(internal.whatsapp.recordSent, {
      conversationId: input.conversationId,
      messageId: sent.id,
      length: input.content.length,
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

async function writer(ctx: MutationCtx, args: { caseId: Id<"whatsappCases">; lineAllowed: boolean }) {
  const user = await requireUser(ctx);
  requirePermission(user, "atendimentos.write");
  return { user, row: await loadCase(ctx, user, args.caseId, args.lineAllowed) };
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
    const { lineAllowed } = await lineOf(ctx, args.caseId);
    return await ctx.runMutation(internal.whatsappCases.saveTransfer, { ...args, lineAllowed });
  },
});

export const saveTransfer = internalMutation({
  args: { ...transferFields, lineAllowed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args);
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
    const { lineAllowed } = await lineOf(ctx, args.caseId);
    return await ctx.runMutation(internal.whatsappCases.saveUpdate, { ...args, lineAllowed });
  },
});

export const saveUpdate = internalMutation({
  args: { ...updateFields, lineAllowed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args);
    await updateCase(ctx, user, row, args);
    return null;
  },
});

export const close = atendimentosWriteAction({
  args: { caseId, resolution: v.string(), notifyCustomer: v.boolean() },
  returns: v.object({ warning }),
  handler: async (ctx, args): Promise<{ warning: string | null }> => {
    const { lineAllowed, thread } = await lineOf(ctx, args.caseId);
    let conversation: ChatwootConversation | undefined;
    if (args.notifyCustomer && thread) {
      if (!lineAllowed) {
        throw ruleViolation("Só quem atende a linha pode avisar o cliente. Desmarque o aviso.");
      }
      // O cliente pode ter voltado em outra conversa: a resposta vai na mais recente.
      conversation = (await conversationsOf(thread))[0];
      if (conversation) requireCanMessage(conversation);
    }
    const protocol: string = await ctx.runMutation(internal.whatsappCases.saveClose, {
      caseId: args.caseId,
      resolution: args.resolution,
      lineAllowed,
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
  args: { caseId, resolution: v.string(), lineAllowed: v.boolean() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args);
    await closeCase(ctx, user, row, args.resolution);
    return protocolOf(row);
  },
});

export const reopen = atendimentosWriteAction({
  args: { caseId, dueAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const { lineAllowed } = await lineOf(ctx, args.caseId);
    return await ctx.runMutation(internal.whatsappCases.saveReopen, { ...args, lineAllowed });
  },
});

export const saveReopen = internalMutation({
  args: { caseId, dueAt: v.number(), lineAllowed: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { user, row } = await writer(ctx, args);
    await reopenCase(ctx, user, row, args.dueAt);
    return null;
  },
});

const orderFields = {
  caseId,
  type: serviceOrderType,
  customerId: v.id("customers"),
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
    const { lineAllowed } = await lineOf(ctx, args.caseId);
    return await ctx.runMutation(internal.whatsappCases.saveServiceOrder, { ...args, lineAllowed });
  },
});

export const saveServiceOrder = internalMutation({
  args: { ...orderFields, lineAllowed: v.boolean() },
  returns: v.id("serviceOrders"),
  handler: async (ctx, { caseId: id, lineAllowed, ...order }) => {
    const { user, row } = await writer(ctx, { caseId: id, lineAllowed });
    requirePermission(user, "ordens.write");
    return await createCaseOrder(ctx, user, row, order);
  },
});

/**
 * Registro interno por email: só para alguém da equipe, nunca um endereço
 * digitado. O Chatwoot manda a conversa inteira, sem as notas internas.
 */
const MAX_TRANSCRIPTS = 5;

export const emailConversation = atendimentosWriteAction({
  args: { caseId, recipientId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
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
    const conversations = (await conversationsOf(thread)).slice(0, MAX_TRANSCRIPTS).reverse();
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
    const { user, row } = await writer(ctx, { caseId: args.caseId, lineAllowed: true });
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
