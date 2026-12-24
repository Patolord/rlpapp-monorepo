import { markOf } from "@rlpapp/shared/whatsapp/changes";
import type { Infer } from "convex/values";
import type { ChatwootConversation } from "./client";
import {
  CHATWOOT_CONVERSATIONS_PAGE_SIZE,
  type ChatwootConversationList,
  countConversations,
  listConversations,
  listConversationsSince,
  listInboxes,
} from "./client";
import type { metricsResultValidator } from "./validators";

// As métricas varrem no máximo MAX_PAGES páginas de conversas abertas para
// contar quem aguarda retorno.
const MAX_PAGES = 10;

async function allOpenConversations(inboxId: number, first?: ChatwootConversationList) {
  const conversations: ChatwootConversation[] = [];
  let allCount: number | null = null;
  let complete = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result =
      page === 1 && first ? first : await listConversations({ status: "open", inboxId, page });
    allCount ??= result.meta.allCount;
    conversations.push(...result.conversations);
    if (result.conversations.length < CHATWOOT_CONVERSATIONS_PAGE_SIZE) {
      complete = true;
      break;
    }
  }
  const partial = !complete || (allCount !== null && allCount > conversations.length);
  return { conversations, allCount, partial };
}

const countPending = (inboxId: number) => countConversations({ status: "pending", inboxId });

/**
 * Indicadores de uma linha, ou null se nada mudou desde `tag`. A lista vem pela
 * última atividade: mensagem numa conversa antiga a traz para a primeira
 * página, e abrir ou resolver uma muda o total. Com a primeira página igual,
 * as outras são as mesmas e não precisam ser relidas.
 */
export async function conversationMetricsSince(
  inboxId: number,
  directContactIds: number[],
  tag: string | undefined
) {
  const [etag, knownPending, knownDirect] = (tag ?? "").split(" ");
  const [open, pendingCount] = await Promise.all([
    listConversationsSince({ status: "open", inboxId }, etag),
    countPending(inboxId),
  ]);
  const direct = markOf(directContactIds);
  if (open.list === null && knownPending === String(pendingCount) && knownDirect === direct) {
    return null;
  }
  const metrics = await conversationMetrics(inboxId, directContactIds, {
    first: open.list ?? undefined,
    pendingCount,
  });
  // Com `list: null` a primeira página foi relida agora e pode já ser outra.
  return { metrics, tag: open.list && open.etag ? `${open.etag} ${pendingCount} ${direct}` : null };
}

/** Indicadores de uma linha. */
export async function conversationMetrics(
  inboxId: number,
  directContactIds: number[],
  read?: { first?: ChatwootConversationList; pendingCount: number }
) {
  const [inboxes, open, pendingCount] = await Promise.all([
    listInboxes(),
    allOpenConversations(inboxId, read?.first),
    read ? read.pendingCount : countPending(inboxId),
  ]);
  const rows = open.conversations.filter(
    (row) => row.status === "open" && row.inboxId === inboxId
  );
  const waitingCount = rows.filter(
    (row) =>
      row.awaitingReply && !(row.sender.id !== null && directContactIds.includes(row.sender.id))
  ).length;
  return {
    openCount: Math.max(open.allCount ?? 0, rows.length),
    waitingCount,
    pendingCount,
    byInbox: [
      {
        inboxId,
        inboxName: inboxes.find((inbox) => inbox.id === inboxId)?.name ?? `Linha ${inboxId}`,
        openCount: rows.length,
        waitingCount,
      },
    ],
    partial: open.partial,
  };
}

/** Indicadores zerados, com o motivo. */
export const noMetrics = (
  configured: boolean,
  message: string
): Infer<typeof metricsResultValidator> => ({
  configured,
  message,
  openCount: 0,
  waitingCount: 0,
  pendingCount: 0,
  byInbox: [],
  partial: false,
});
