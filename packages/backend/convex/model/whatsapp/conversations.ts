import {
  CHATWOOT_CONVERSATIONS_PAGE_SIZE,
  type ChatwootConversation,
  type ChatwootConversationList,
  listConversations,
  searchConversations,
} from "./client";
import type { InboxScope } from "./scope";

// "Carregar mais" na tela pede mais páginas; cada atualização relê todas elas.
const MAX_PAGES = 10;

async function conversationPages(input: {
  inboxId?: number;
  status?: string;
  search?: string;
  pages?: number;
}): Promise<ChatwootConversationList & { hasMore: boolean }> {
  const search = input.search?.trim();
  if (search) {
    const conversations = await searchConversations({ ...input, search });
    return {
      conversations,
      hasMore: false,
      meta: { mineCount: null, unassignedCount: null, assignedCount: null, allCount: null },
    };
  }

  const pages = Math.min(Math.max(Math.floor(input.pages ?? 1), 1), MAX_PAGES);
  const byId = new Map<number, ChatwootConversation>();
  let meta: ChatwootConversationList["meta"] | null = null;
  let hasMore = false;
  for (let page = 1; page <= pages; page += 1) {
    const result = await listConversations({ ...input, page });
    meta ??= result.meta;
    for (const row of result.conversations) {
      if (!byId.has(row.id)) byId.set(row.id, row);
    }
    hasMore = result.conversations.length >= CHATWOOT_CONVERSATIONS_PAGE_SIZE;
    if (!hasMore) break;
  }
  return {
    conversations: [...byId.values()],
    hasMore: hasMore && pages < MAX_PAGES,
    meta: meta ?? { mineCount: null, unassignedCount: null, assignedCount: null, allCount: null },
  };
}

const EMPTY_META: ChatwootConversationList["meta"] = {
  mineCount: null,
  unassignedCount: null,
  assignedCount: null,
  allCount: null,
};

/** Só a linha do usuário. A busca do Chatwoot olha todas, então filtra depois. */
export async function scopedConversationPages(
  scope: InboxScope,
  input: { status?: string; search?: string; pages?: number }
): Promise<ChatwootConversationList & { hasMore: boolean }> {
  if (scope.kind === "none") return { conversations: [], hasMore: false, meta: EMPTY_META };
  const { inboxId } = scope;
  const found = await conversationPages({ ...input, inboxId });
  return { ...found, conversations: found.conversations.filter((row) => row.inboxId === inboxId) };
}
