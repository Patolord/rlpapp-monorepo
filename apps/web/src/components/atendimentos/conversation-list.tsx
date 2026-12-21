import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  CHATWOOT_CONVERSATION_STATUS_LABELS,
  type ChatwootConversationStatus,
} from "@rlpapp/shared/whatsapp/labels";
import type { FunctionReturnType } from "convex/server";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { attachmentLabel } from "./message-bubble";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

function statusLabel(status: string) {
  return (
    CHATWOOT_CONVERSATION_STATUS_LABELS[status as ChatwootConversationStatus] ?? status
  );
}

function statusVariant(status: string) {
  if (status === "open") return "info" as const;
  if (status === "pending") return "warning" as const;
  if (status === "resolved") return "success" as const;
  return "muted" as const;
}

function preview(conversation: Conversation) {
  const last = conversation.lastMessage;
  if (!last) return "Sem mensagens";
  const text =
    last.attachments.length > 0 && !last.content
      ? attachmentLabel(last.attachments[0]?.fileType ?? null)
      : (last.content ?? "—");
  return last.private ? `Nota interna: ${text}` : text;
}

function when(conversation: Conversation) {
  const ts = conversation.lastActivityAt ?? conversation.createdAt;
  if (!ts) return "";
  return new Date(ts).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConversationList({
  conversations,
  selectedId,
  loading,
  onSelect,
  inboxNames,
  hasMore,
  onLoadMore,
}: {
  conversations: Conversation[];
  selectedId: number | null;
  loading: boolean;
  onSelect: (conversation: Conversation) => void;
  inboxNames: Map<number, string>;
  hasMore: boolean;
  onLoadMore: () => void;
}) {
  return (
    <div className="min-h-0 overflow-auto border-r border-slate-100 bg-white">
      {loading && conversations.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Carregando conversas...</p>
      ) : conversations.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">Nenhuma conversa neste filtro.</p>
      ) : (
        <ul>
          {conversations.map((conversation) => {
            const waiting = conversation.lastMessage?.messageType === "incoming";
            const inboxName =
              conversation.inboxId != null ? inboxNames.get(conversation.inboxId) : undefined;
            return (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => onSelect(conversation)}
                  className={cn(
                    "flex w-full flex-col gap-1 border-b border-slate-100 px-3 py-3 text-left transition-colors",
                    selectedId === conversation.id ? "bg-slate-50" : "hover:bg-slate-50/70"
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-slate-900">
                      {conversation.sender.name ?? conversation.sender.phoneNumber ?? "Sem nome"}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
                      {when(conversation)}
                    </span>
                  </div>
                  <p className="truncate text-xs text-slate-500">
                    {conversation.sender.phoneNumber ?? "Sem telefone"}
                    {inboxName ? ` · ${inboxName}` : ""}
                  </p>
                  <p
                    className={cn(
                      "line-clamp-2 text-xs",
                      conversation.lastMessage?.private ? "italic text-amber-800" : "text-slate-600"
                    )}
                  >
                    {preview(conversation)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Badge variant={statusVariant(conversation.status)}>
                      {statusLabel(conversation.status)}
                    </Badge>
                    {waiting && conversation.status === "open" ? (
                      <Badge variant="warning">Aguardando retorno</Badge>
                    ) : null}
                    {conversation.unreadCount > 0 ? (
                      <Badge variant="info">{conversation.unreadCount}{" "}
                        {conversation.unreadCount === 1 ? "não lida" : "não lidas"}</Badge>
                    ) : null}
                  </div>
                </button>
              </li>
            );
          })}
          {hasMore ? (
            <li className="flex justify-center p-3">
              <Button type="button" variant="outline" size="sm" onClick={onLoadMore}>
                Carregar mais conversas
              </Button>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
