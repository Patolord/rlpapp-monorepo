import type { ChatwootConversation } from "./client";
import { CHATWOOT_CONVERSATIONS_PAGE_SIZE, listConversations, listInboxes } from "./client";

// As métricas varrem no máximo MAX_PAGES páginas de conversas abertas para
// contar quem aguarda retorno.
const MAX_PAGES = 10;

async function allOpenConversations(inboxId: number) {
  const conversations: ChatwootConversation[] = [];
  let allCount: number | null = null;
  let complete = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await listConversations({ status: "open", inboxId, page });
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

/** Indicadores de uma linha. */
export async function conversationMetrics(inboxId: number, directContactIds: number[]) {
  const [inboxes, open, pending] = await Promise.all([
    listInboxes(),
    allOpenConversations(inboxId),
    listConversations({ status: "pending", inboxId, page: 1 }),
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
    pendingCount: Math.max(pending.meta.allCount ?? 0, pending.conversations.length),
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
