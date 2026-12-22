import type { Doc } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import { forbidden } from "../../lib/accessErrors";
import { getConversation } from "./client";

/**
 * A linha que o usuário atende: uma só, a do cadastro dele (Configurações →
 * Usuários), também para administração e diretoria. O token do Chatwoot é de
 * administrador e lê todas as linhas, então é aqui que o acesso é limitado.
 */
export type InboxScope =
  | { kind: "inbox"; inboxId: number }
  | { kind: "none"; message: string };

// As telas consultam a cada poucos segundos, e a linha de uma conversa quase
// nunca muda. O cache vive enquanto o isolate do Convex viver.
const CONVERSATION_INBOX_TTL_MS = 10 * 60_000;
const CONVERSATION_INBOX_LIMIT = 1000;

const conversationInbox = new Map<number, { at: number; inboxId: number | null }>();

export function clearInboxScopeCache() {
  conversationInbox.clear();
}

export function inboxScope(user: Pick<Doc<"users">, "whatsappInboxId">): InboxScope {
  if (user.whatsappInboxId === undefined) {
    return {
      kind: "none",
      message:
        "Seu cadastro ainda não tem uma linha do WhatsApp. Peça à administração para escolher a sua em Configurações → Usuários.",
    };
  }
  return { kind: "inbox", inboxId: user.whatsappInboxId };
}

/** A linha de quem chamou a action (as actions não leem o banco). */
export async function scopeOf(ctx: ActionCtx): Promise<InboxScope> {
  return await ctx.runQuery(internal.whatsapp.viewer, {});
}

export function scopeAllowsInbox(scope: InboxScope, inboxId: number | null): boolean {
  return scope.kind === "inbox" && scope.inboxId === inboxId;
}

async function inboxOfConversation(conversationId: number): Promise<number | null> {
  const cached = conversationInbox.get(conversationId);
  if (cached && Date.now() - cached.at < CONVERSATION_INBOX_TTL_MS) return cached.inboxId;
  const { inboxId } = await getConversation(conversationId);
  if (conversationInbox.size >= CONVERSATION_INBOX_LIMIT) conversationInbox.clear();
  conversationInbox.set(conversationId, { at: Date.now(), inboxId });
  return inboxId;
}

type OwnInbox = Extract<InboxScope, { kind: "inbox" }>;

export function requireInbox(scope: InboxScope): asserts scope is OwnInbox {
  if (scope.kind === "none") throw forbidden(scope.message, "atendimentos.read");
}

/** Recusa ler, responder ou marcar como lida uma conversa de linha que o usuário não atende. */
export async function requireConversationInScope(scope: InboxScope, conversationId: number) {
  requireInbox(scope);
  assertInbox(scope, await inboxOfConversation(conversationId));
}

function assertInbox(scope: InboxScope, inboxId: number | null) {
  if (!scopeAllowsInbox(scope, inboxId)) {
    throw forbidden("Esta conversa é de uma linha que você não atende.", "atendimentos.read");
  }
}

/** O painel e os vínculos usam o remetente informado pelo Chatwoot, nunca pelo navegador. */
export async function scopedConversation(scope: InboxScope, conversationId: number) {
  requireInbox(scope);
  const conversation = await getConversation(conversationId);
  assertInbox(scope, conversation.inboxId);
  return conversation;
}

export async function scopedContact(scope: InboxScope, conversationId: number) {
  const { inboxId, sender } = await scopedConversation(scope, conversationId);
  return {
    chatwootConversationId: conversationId,
    chatwootInboxId: inboxId ?? undefined,
    chatwootContactId: sender.id ?? undefined,
    phone: sender.phoneNumber ?? undefined,
  };
}
