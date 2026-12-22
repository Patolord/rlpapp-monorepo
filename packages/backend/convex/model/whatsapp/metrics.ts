import type { ChatwootConversation } from "./client";
import { CHATWOOT_CONVERSATIONS_PAGE_SIZE, listConversations, listInboxes } from "./client";

// As métricas varrem no máximo MAX_PAGES páginas de conversas abertas para
// contar quem aguarda retorno.
const MAX_PAGES = 10;

async function allOpenConversations(inboxId?: number) {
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

async function scan(inboxIds: number[] | null) {
  if (inboxIds === null) {
    const [open, pending] = await Promise.all([
      allOpenConversations(),
      listConversations({ status: "pending", page: 1 }),
    ]);
    return {
      open,
      pendingCount: Math.max(pending.meta.allCount ?? 0, pending.conversations.length),
    };
  }
  const perInbox = await Promise.all(
    inboxIds.map(async (inboxId) => {
      const [open, pending] = await Promise.all([
        allOpenConversations(inboxId),
        listConversations({ status: "pending", inboxId, page: 1 }),
      ]);
      return { open, pending };
    })
  );
  return {
    open: {
      conversations: perInbox.flatMap((row) => row.open.conversations),
      allCount: perInbox.reduce((sum, row) => sum + (row.open.allCount ?? 0), 0),
      partial: perInbox.some((row) => row.open.partial),
    },
    pendingCount: perInbox.reduce(
      (sum, row) =>
        sum + Math.max(row.pending.meta.allCount ?? 0, row.pending.conversations.length),
      0
    ),
  };
}

/** `inboxIds` null: todas as linhas. */
export async function conversationMetrics(inboxIds: number[] | null, directContactIds: number[]) {
  const [allInboxes, { open, pendingCount }] = await Promise.all([
    listInboxes(),
    scan(inboxIds),
  ]);
  const inboxes =
    inboxIds === null ? allInboxes : allInboxes.filter((inbox) => inboxIds.includes(inbox.id));
  const inboxName = new Map<number, string>(inboxes.map((inbox) => [inbox.id, inbox.name]));
  const byInbox = new Map<number, { openCount: number; waitingCount: number }>();
  const ensure = (inboxId: number) => {
    const current = byInbox.get(inboxId) ?? { openCount: 0, waitingCount: 0 };
    byInbox.set(inboxId, current);
    return current;
  };
  for (const inbox of inboxes) ensure(inbox.id);
  let waitingCount = 0;
  for (const conversation of open.conversations) {
    if (conversation.status !== "open") continue;
    const bucket = ensure(conversation.inboxId ?? 0);
    bucket.openCount += 1;
    const direct =
      conversation.sender.id !== null && directContactIds.includes(conversation.sender.id);
    if (conversation.awaitingReply && !direct) {
      waitingCount += 1;
      bucket.waitingCount += 1;
    }
  }
  const scannedOpen = open.conversations.filter((row) => row.status === "open").length;
  return {
    openCount: Math.max(open.allCount ?? 0, scannedOpen),
    waitingCount,
    pendingCount,
    byInbox: [...byInbox.entries()]
      .filter(([inboxId]) => inboxId !== 0 || inboxes.length === 0)
      .map(([inboxId, counts]) => ({
        inboxId,
        inboxName: inboxName.get(inboxId) ?? `Caixa ${inboxId}`,
        openCount: counts.openCount,
        waitingCount: counts.waitingCount,
      })),
    partial: open.partial,
  };
}
