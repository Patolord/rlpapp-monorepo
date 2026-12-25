import { api } from "@rlpapp/backend/convex/_generated/api";
import {
  CHATWOOT_CONVERSATION_STATUS_LABELS,
  type ChatwootConversationStatus,
} from "@rlpapp/shared/whatsapp/labels";
import type { FunctionReturnType } from "convex/server";
import { Clock3, FileText, Image as ImageIcon, Lock, Mic, Sparkles } from "lucide-react";

import { listTimeLabel } from "@/lib/atendimentos/chat-time";
import { cn } from "@/lib/utils";

import { ContactAvatar } from "./contact-avatar";
import { attachmentLabel, DeliveryTicks, isOutgoing } from "./message-bubble";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

function Preview({ conversation }: { conversation: Conversation }) {
  const last = conversation.lastMessage;
  if (!last) return <span className="italic">Sem mensagens</span>;
  const attachment = last.attachments[0];
  const AttachmentIcon =
    attachment?.fileType === "audio" ? Mic : attachment?.fileType === "image" ? ImageIcon : FileText;
  const text = last.content ?? (attachment ? attachmentLabel(attachment.fileType) : "");
  return (
    <>
      {last.private ? (
        <Lock aria-label="Nota interna" className="size-3.5 shrink-0 text-amber-700" />
      ) : isOutgoing(last) ? (
        <DeliveryTicks status={last.status} className="shrink-0" />
      ) : null}
      {attachment ? <AttachmentIcon className="size-3.5 shrink-0" /> : null}
      <span className={cn("truncate", last.private && "text-amber-800")}>
        {last.private ? `Nota interna: ${text}` : text}
      </span>
    </>
  );
}

export function ConversationList({
  conversations,
  draftedIds,
  selectedId,
  loading,
  onSelect,
  hasMore,
  onLoadMore,
}: {
  conversations: Conversation[];
  /** Conversas com rascunho de agente à espera de uma pessoa. */
  draftedIds: ReadonlySet<number>;
  selectedId: number | null;
  loading: boolean;
  onSelect: (conversation: Conversation) => void;
  hasMore: boolean;
  onLoadMore: () => void;
}) {
  if (loading && conversations.length === 0) {
    return <p className="px-6 py-8 text-center text-sm text-slate-500">Carregando conversas...</p>;
  }
  if (conversations.length === 0) {
    return (
      <p className="px-6 py-8 text-center text-sm text-slate-500">Nenhuma conversa neste filtro.</p>
    );
  }
  return (
    <ul>
      {conversations.map((conversation) => {
        const ts = conversation.lastActivityAt ?? conversation.createdAt;
        const unread = conversation.unreadCount;
        const selected = selectedId === conversation.id;
        const drafted = draftedIds.has(conversation.id);
        const name = conversation.sender.name ?? conversation.sender.phoneNumber ?? "Sem nome";
        return (
          <li key={conversation.id}>
            <button
              type="button"
              onClick={() => onSelect(conversation)}
              aria-current={selected ? "true" : undefined}
              className={cn(
                "group flex w-full items-center gap-3 pl-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                selected ? "bg-[#e6ecf5]" : "hover:bg-[#f4f6fa]"
              )}
            >
              <ContactAvatar
                name={conversation.sender.name}
                thumbnail={conversation.sender.thumbnail}
                seed={conversation.sender.id}
              />
              <span
                className={cn(
                  "flex min-w-0 flex-1 flex-col gap-0.5 border-b border-[#e9edf2] py-2.5 pr-3",
                  selected && "border-transparent"
                )}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[15.5px] text-slate-900">{name}</span>
                  <span
                    className={cn(
                      "shrink-0 text-xs tabular-nums",
                      unread > 0 ? "font-medium text-primary" : "text-slate-500"
                    )}
                  >
                    {ts ? listTimeLabel(ts) : ""}
                  </span>
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1 text-[13.5px] text-slate-500">
                    <Preview conversation={conversation} />
                  </span>
                  {unread > 0 ? (
                    <span
                      aria-label={`${unread} ${unread === 1 ? "não lida" : "não lidas"}`}
                      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground"
                    >
                      {unread}
                    </span>
                  ) : null}
                </span>
                {drafted ||
                conversation.direct ||
                conversation.awaitingReply ||
                conversation.status !== "open" ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-[11.5px]">
                    {conversation.status === "open" && conversation.awaitingReply ? (
                      <span className="flex shrink-0 items-center gap-1 font-medium text-amber-700">
                        <Clock3 className="size-3" />
                        Aguardando retorno
                      </span>
                    ) : null}
                    {drafted ? (
                      <span className="flex shrink-0 items-center gap-1 font-medium text-primary">
                        <Sparkles className="size-3" />
                        Rascunho pronto
                      </span>
                    ) : null}
                    {conversation.direct ? (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 font-medium text-slate-600">
                        Direto
                      </span>
                    ) : null}
                    {conversation.status !== "open" ? (
                      <span className="shrink-0 rounded bg-slate-100 px-1.5 font-medium text-slate-600">
                        {CHATWOOT_CONVERSATION_STATUS_LABELS[
                          conversation.status as ChatwootConversationStatus
                        ] ?? conversation.status}
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
      {hasMore ? (
        <li className="flex justify-center p-3">
          <button
            type="button"
            onClick={onLoadMore}
            className="rounded-full px-4 py-1.5 text-[13px] font-medium text-primary hover:bg-primary/10"
          >
            Carregar mais conversas
          </button>
        </li>
      ) : null}
    </ul>
  );
}
