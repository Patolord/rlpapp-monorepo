import type { Doc } from "../../_generated/dataModel";
import { internal } from "../../_generated/api";
import type { ActionCtx, QueryCtx } from "../../_generated/server";
import { forbidden } from "../../lib/accessErrors";
import { hasPermission } from "../../lib/rbac";
import {
  type ChatwootAgent,
  type ChatwootInbox,
  chatwootConfig,
  getConversation,
  listAgents,
  listInboxes,
  listInboxMemberIds,
} from "./client";

/**
 * Linhas que o usuário enxerga. O token do Chatwoot é um só (de administrador),
 * então quem atende é achado pelo e-mail: vê as linhas de que é membro no
 * Chatwoot. Administrador do Chatwoot e quem tem `atendimentos.todas_linhas`
 * veem todas, salvo a restrição individual em Configurações → Usuários.
 */
export type InboxScope =
  | { kind: "all" }
  | { kind: "inboxes"; inboxIds: number[] }
  | { kind: "none"; message: string };

type Directory = {
  agents: ChatwootAgent[];
  inboxes: ChatwootInbox[];
  members: Map<number, number[]>;
};

// As telas consultam a cada poucos segundos; atendentes e membros de linha
// mudam raramente. O cache vive enquanto o isolate do Convex viver.
const DIRECTORY_TTL_MS = 5 * 60_000;
const CONVERSATION_INBOX_TTL_MS = 10 * 60_000;
const CONVERSATION_INBOX_LIMIT = 1000;

let directoryCache: { key: string; at: number; directory: Directory } | null = null;
const conversationInbox = new Map<number, { at: number; inboxId: number | null }>();

function cacheKey() {
  const config = chatwootConfig();
  return `${config.baseUrl}|${config.accountId}`;
}

export function clearInboxScopeCache() {
  directoryCache = null;
  conversationInbox.clear();
}

async function loadDirectory(): Promise<Directory> {
  const key = cacheKey();
  if (directoryCache && directoryCache.key === key && Date.now() - directoryCache.at < DIRECTORY_TTL_MS) {
    return directoryCache.directory;
  }
  const [agents, inboxes] = await Promise.all([listAgents(), listInboxes()]);
  const memberLists = await Promise.all(inboxes.map((inbox) => listInboxMemberIds(inbox.id)));
  const members = new Map(inboxes.map((inbox, index) => [inbox.id, memberLists[index] ?? []]));
  const directory = { agents, inboxes, members };
  directoryCache = { key, at: Date.now(), directory };
  return directory;
}

/** O que a action precisa saber de quem pede (as actions não leem o banco). */
export type InboxViewer = {
  email: string | null;
  allInboxes: boolean;
  inboxId?: number;
  /** Linhas particulares de outras pessoas: ninguém mais as vê. */
  hiddenInboxIds: number[];
};

/** Linhas particulares de outros usuários. As de um dono desativado seguem fechadas. */
export async function hiddenInboxIdsFor(ctx: QueryCtx, user: Doc<"users">): Promise<number[]> {
  const owners = await ctx.db
    .query("users")
    .withIndex("by_whatsappPrivateInboxId", (q) => q.gt("whatsappPrivateInboxId", 0))
    .take(1000);
  return owners.flatMap((owner) =>
    owner._id !== user._id && owner.whatsappPrivateInboxId !== undefined
      ? [owner.whatsappPrivateInboxId]
      : []
  );
}

/** As linhas de quem chamou a action. */
export async function scopeOf(ctx: ActionCtx): Promise<InboxScope> {
  return await resolveInboxScope(await ctx.runQuery(internal.whatsapp.viewer, {}));
}

export async function inboxViewer(ctx: QueryCtx, user: Doc<"users">): Promise<InboxViewer> {
  return {
    email: user.email?.trim().toLowerCase() || null,
    allInboxes: hasPermission(user, "atendimentos.todas_linhas"),
    inboxId: user.whatsappInboxId,
    hiddenInboxIds: await hiddenInboxIdsFor(ctx, user),
  };
}

export async function resolveInboxScope(viewer: InboxViewer): Promise<InboxScope> {
  const scope = await withoutHidden(await permittedInboxes(viewer), viewer.hiddenInboxIds);
  // A restrição só reduz o acesso. Não libera uma linha de outra pessoa nem
  // volta a mostrar as demais quando a pessoa sai da linha selecionada.
  if (viewer.inboxId === undefined || scope.kind === "none") return scope;
  if (!scopeAllowsInbox(scope, viewer.inboxId)) {
    return {
      kind: "none",
      message: "Você não tem acesso à linha escolhida. Peça ao administrador para revisar seu cadastro.",
    };
  }
  return { kind: "inboxes", inboxIds: [viewer.inboxId] };
}

async function withoutHidden(scope: InboxScope, hidden: number[]): Promise<InboxScope> {
  if (hidden.length === 0 || scope.kind === "none") return scope;
  const inboxIds =
    scope.kind === "all" ? (await listInboxes()).map((inbox) => inbox.id) : scope.inboxIds;
  const visible = inboxIds.filter((id) => !hidden.includes(id));
  return visible.length > 0
    ? { kind: "inboxes", inboxIds: visible }
    : { kind: "none", message: "As linhas que você atenderia são particulares de outra pessoa." };
}

async function permittedInboxes(viewer: InboxViewer): Promise<InboxScope> {
  if (viewer.allInboxes) return { kind: "all" };
  const email = viewer.email;
  if (!email) {
    return {
      kind: "none",
      message: "Seu usuário não tem e-mail no rlpapp, então não dá para achar você no Chatwoot.",
    };
  }
  const directory = await loadDirectory();
  const agent = directory.agents.find((row) => row.email === email);
  if (!agent) {
    return {
      kind: "none",
      message: `Nenhum atendente do Chatwoot usa o e-mail ${email}. Peça ao administrador do Chatwoot para cadastrar você com esse e-mail.`,
    };
  }
  if (agent.administrator) return { kind: "all" };
  const inboxIds = directory.inboxes
    .filter((inbox) => directory.members.get(inbox.id)?.includes(agent.id))
    .map((inbox) => inbox.id);
  if (inboxIds.length === 0) {
    return {
      kind: "none",
      message: `${agent.name ?? email} não é membro de nenhuma linha no Chatwoot. Peça ao administrador do Chatwoot para incluir você na sua linha.`,
    };
  }
  return { kind: "inboxes", inboxIds };
}

export function scopeAllowsInbox(scope: InboxScope, inboxId: number | null): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "none") return false;
  return inboxId !== null && scope.inboxIds.includes(inboxId);
}

async function inboxOfConversation(conversationId: number): Promise<number | null> {
  const cached = conversationInbox.get(conversationId);
  if (cached && Date.now() - cached.at < CONVERSATION_INBOX_TTL_MS) return cached.inboxId;
  const { inboxId } = await getConversation(conversationId);
  if (conversationInbox.size >= CONVERSATION_INBOX_LIMIT) conversationInbox.clear();
  conversationInbox.set(conversationId, { at: Date.now(), inboxId });
  return inboxId;
}

/** Recusa ler, responder ou marcar como lida uma conversa de linha que o usuário não atende. */
export async function requireConversationInScope(scope: InboxScope, conversationId: number) {
  if (scope.kind === "all") return;
  if (scope.kind === "none") throw forbidden(scope.message, "atendimentos.read");
  assertInbox(scope, await inboxOfConversation(conversationId));
}

function assertInbox(scope: InboxScope, inboxId: number | null) {
  if (!scopeAllowsInbox(scope, inboxId)) {
    throw forbidden(
      "Esta conversa é de uma linha que você não atende no Chatwoot.",
      "atendimentos.todas_linhas"
    );
  }
}

/** O painel e os vínculos usam o remetente informado pelo Chatwoot, nunca pelo navegador. */
export async function scopedConversation(scope: InboxScope, conversationId: number) {
  if (scope.kind === "none") throw forbidden(scope.message, "atendimentos.read");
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
