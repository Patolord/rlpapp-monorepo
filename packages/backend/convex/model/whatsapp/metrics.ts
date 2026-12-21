import type { ChatwootConversation } from "./client";
import { CHATWOOT_CONVERSATIONS_PAGE_SIZE, listConversations, listInboxes } from "./client";

// As métricas varrem no máximo MAX_PAGES páginas de conversas abertas para
// contar quem aguarda retorno.
const MAX_PAGES = 10;

function isWaiting(conversation: ChatwootConversation): boolean {
  if (conversation.status !== "open") return false;
  if (conversation.waitingSince) return true;
  return conversation.lastMessage?.messageType === "incoming";
}

async function allOpenConversations() {
  const conversations: ChatwootConversation[] = [];
  let allCount: number | null = null;
  let complete = false;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const result = await listConversations({ status: "open", page });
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

export async function conversationMetrics() {
  const [inboxes, open, pending] = await Promise.all([
    listInboxes(),
    allOpenConversations(),
    listConversations({ status: "pending", page: 1 }),
  ]);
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
    if (isWaiting(conversation)) {
      waitingCount += 1;
      bucket.waitingCount += 1;
    }
  }
  const scannedOpen = open.conversations.filter((row) => row.status === "open").length;
  return {
    openCount: Math.max(open.allCount ?? 0, scannedOpen),
    waitingCount,
    pendingCount: Math.max(pending.meta.allCount ?? 0, pending.conversations.length),
    byInbox: [...byInbox.entries()]
      .filter(([inboxId]) => inboxId !== 0 || inboxes.length === 0)
      .map(([inboxId, counts]) => ({
        inboxId,
        inboxName: inboxName.get(inboxId) ?? `Caixa ${inboxId}`,
        openCount: counts.openCount,
        waitingCount: counts.waitingCount,
      })),
    inboxes,
    partial: open.partial,
  };
}
