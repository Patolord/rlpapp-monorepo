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

export async function conversationPages(input: {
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

/** Só as linhas que o usuário atende; com mais de uma, junta as listas de cada linha. */
export async function scopedConversationPages(
  scope: InboxScope,
  input: { inboxId?: number; status?: string; search?: string; pages?: number }
): Promise<ChatwootConversationList & { hasMore: boolean }> {
  if (scope.kind === "all") return await conversationPages(input);
  const inboxIds =
    scope.kind === "none"
      ? []
      : scope.inboxIds.filter((id) => input.inboxId === undefined || id === input.inboxId);
  if (inboxIds.length === 0) return { conversations: [], hasMore: false, meta: EMPTY_META };

  if (input.search?.trim()) {
    const found = await conversationPages(input);
    return {
      ...found,
      conversations: found.conversations.filter(
        (row) => row.inboxId !== null && inboxIds.includes(row.inboxId)
      ),
    };
  }
  const perInbox = await Promise.all(
    inboxIds.map((inboxId) => conversationPages({ ...input, inboxId }))
  );
  const counts = perInbox.map((result) => result.meta.allCount);
  return {
    conversations: perInbox
      .flatMap((result) => result.conversations)
      .sort((a, b) => (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0)),
    hasMore: perInbox.some((result) => result.hasMore),
    meta: {
      ...EMPTY_META,
      allCount: counts.every((count) => count !== null)
        ? counts.reduce<number>((sum, count) => sum + (count ?? 0), 0)
        : null,
    },
  };
}
