import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useAction } from "convex/react";
import {
  CHATWOOT_CONVERSATION_STATUS_LABELS,
  type ChatwootConversationStatus,
} from "@rlpapp/shared/whatsapp/labels";
import { marksOf } from "@rlpapp/shared/whatsapp/changes";
import { ArrowLeft, FilePlus2, Info, SendHorizontal } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { dayLabel, sameDay } from "@/lib/atendimentos/chat-time";
import { pollTag, startPolling } from "@/lib/atendimentos/polling";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

import { ContactAvatar } from "./contact-avatar";
import { isOutgoing, type Message, MessageBubble } from "./message-bubble";
import { type ReplyDraft, ReplyDraftCard } from "./reply-draft";
import { TemplateDialog } from "./template-dialog";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

const POLL_MS = 5000;
// O Chatwoot devolve as 20 mensagens mais recentes; só elas são comparadas.
const POLL_WINDOW = 20;

// Papel de parede da conversa, no lugar dos desenhos do WhatsApp: balão, floco
// (ar-condicionado), prédio, chave e duto, em traço azul bem claro.
const WALLPAPER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" fill="none" stroke="#d2dbe9" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
<path d="M22 20h26a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H34l-8 7v-7h-4a6 6 0 0 1-6-6V26a6 6 0 0 1 6-6z"/>
<path d="M128 18v30M115 25.5l26 15M115 40.5l26-15M123 18l5 5 5-5M123 48l5-5 5 5"/>
<path d="M28 160v-38h22v38M50 160v-26h16v26M35 130h4M35 139h4M35 148h4M22 160h50"/>
<path d="M150 112a9 9 0 0 1-12 12l-16 16a4 4 0 0 1-6-6l16-16a9 9 0 0 1 12-12l-6 6 2 4 4 2z"/>
<path d="M84 78h28v14H84zM112 85h12M72 85h12"/>
<circle cx="92" cy="140" r="3"/><circle cx="168" cy="72" r="2.5"/><circle cx="12" cy="90" r="2.5"/>
</svg>`;
const WALLPAPER = {
  backgroundColor: "#e7edf6",
  backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(WALLPAPER_SVG)}")`,
};

function olderCursor({ hasOlder, messages }: { hasOlder: boolean; messages: Message[] }) {
  return hasOlder && messages.length ? Math.min(...messages.map((row) => row.id)) : null;
}

function mergeMessages(current: Map<number, Message>, incoming: Message[]) {
  const next = new Map(current);
  for (const message of incoming) next.set(message.id, message);
  return next;
}

/** As mais recentes que a tela já tem, atividades ocultas inclusive. */
function newestMarks(byId: Map<number, Message>) {
  const newest = [...byId.values()].sort((a, b) => b.id - a.id).slice(0, POLL_WINDOW);
  return marksOf(newest);
}

/** Montado com `key` igual ao ID da conversa: trocar de conversa recomeça o estado. */
export function ConversationThread({
  conversation,
  canWrite,
  sendEnabled,
  onRead,
  draft,
  onDraftChange,
  agentDraft,
  contactOpen,
  onToggleContact,
  onBack,
  protocol,
  onOpenCase,
}: {
  conversation: Conversation;
  canWrite: boolean;
  sendEnabled: boolean | null;
  onRead: (conversationId: number) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
  /** Resposta que um agente deixou pronta para esta conversa. */
  agentDraft: ReplyDraft | null;
  contactOpen: boolean;
  onToggleContact: () => void;
  onBack: () => void;
  /** Protocolo do atendimento em aberto. */
  protocol: string | null;
  /** Ausente quando já há um em aberto ou a pessoa só lê. */
  onOpenCase?: () => void;
}) {
  const listMessages = useAction(api.whatsapp.listAccountMessages);
  const pollMessages = useAction(api.whatsapp.pollMessages);
  const sendMessage = useAction(api.whatsapp.sendAccountMessage);
  const markRead = useAction(api.whatsapp.markAccountConversationRead);
  const [byId, setById] = useState<Map<number, Message>>(() => new Map());
  const held = useRef(byId);
  held.current = byId;
  // O cursor inclui atividades ocultas para avançar até em páginas sem mensagens visíveis.
  const [before, setBefore] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  // O modelo do rascunho preenche a janela; pelo botão "Enviar modelo" ela abre vazia.
  const [draftedTemplate, setDraftedTemplate] = useState<ReplyDraft["template"]>(null);
  // "Usar" passa o texto para a caixa; o rascunho só sai do servidor no envio.
  const [usedDraftId, setUsedDraftId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  // Só acompanha mensagens novas quem já está no fim; quem subiu para ler fica onde está.
  const followNewest = useRef(true);

  const messages = useMemo(
    () =>
      [...byId.values()]
        .filter((message) => message.messageType !== "activity")
        .sort((a, b) => a.id - b.id),
    [byId]
  );
  const canSend = canWrite && conversation.canReply && sendEnabled !== false;
  const newestId = messages.length > 0 ? messages[messages.length - 1]?.id : null;
  const newestIncomingId =
    messages.filter((message) => message.messageType === "incoming").at(-1)?.id ?? null;

  // Abrir a conversa (e receber mensagem do cliente com ela aberta) conta como lida.
  useEffect(() => {
    if (!sendEnabled || loading || error || document.visibilityState === "hidden") return;
    markRead({ conversationId: conversation.id })
      .then((marked) => {
        if (marked) onRead(conversation.id);
      })
      .catch(() => {});
  }, [conversation.id, newestIncomingId, sendEnabled, loading, error, markRead, onRead]);

  useEffect(() => {
    let cancelled = false;
    let first = true;
    let generation = 0;
    const lastTag = pollTag();
    const load = async () => {
      const request = ++generation;
      const known = newestMarks(held.current);
      try {
        const result = await pollMessages({
          conversationId: conversation.id,
          known,
          tag: lastTag.for(known),
        });
        if (cancelled || request !== generation) return;
        setError(result?.message ?? null);
        // null: nada mudou desde o pedido anterior.
        if (result === null || result.message) return;
        const merged = mergeMessages(held.current, result.messages);
        lastTag.keep(newestMarks(merged), result.tag);
        setById((current) => mergeMessages(current, result.messages));
        if (first) setBefore(olderCursor(result));
        first = false;
      } catch (caught) {
        if (cancelled || request !== generation) return;
        setError(getErrorMessage(caught, "Não foi possível carregar as mensagens."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    const stop = startPolling(() => void load(), POLL_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, [conversation.id, pollMessages]);

  useEffect(() => {
    if (newestId !== null && followNewest.current) {
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  }, [newestId]);

  async function onLoadOlder() {
    if (before === null || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const result = await listMessages({ conversationId: conversation.id, before });
      if (result.message) {
        toast.error(result.message);
        return;
      }
      setById((current) => mergeMessages(current, result.messages));
      setBefore(olderCursor(result));
    } catch (caught) {
      toast.error(getErrorMessage(caught, "Não foi possível carregar mensagens anteriores."));
    } finally {
      setLoadingOlder(false);
    }
  }

  async function onSend() {
    const content = draft.trim();
    if (!content || sending || !canSend) return;
    setSending(true);
    try {
      const sent = await sendMessage({ conversationId: conversation.id, content });
      followNewest.current = true;
      setById((current) => mergeMessages(current, [sent]));
      onDraftChange("");
    } catch (caught) {
      toast.error(getErrorMessage(caught, "Não foi possível enviar a mensagem."));
    } finally {
      setSending(false);
    }
  }

  function applyAgentDraft(row: ReplyDraft) {
    if (row.template) {
      setDraftedTemplate(row.template);
      setTemplateOpen(true);
      return;
    }
    onDraftChange(draft.trim() ? `${draft.trimEnd()}\n\n${row.content}` : row.content);
    setUsedDraftId(row._id);
  }

  const title = conversation.sender.name ?? conversation.sender.phoneNumber ?? "Conversa";
  const statusLabel =
    conversation.status === "open"
      ? conversation.awaitingReply
        ? "Aguardando retorno"
        : null
      : (CHATWOOT_CONVERSATION_STATUS_LABELS[conversation.status as ChatwootConversationStatus] ??
        conversation.status);
  const subtitle = conversation.sender.name ? conversation.sender.phoneNumber : null;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <header className="flex h-[60px] shrink-0 items-center gap-2 border-b border-[#dfe5ee] bg-[#f0f3f8] px-3 md:px-4">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-ml-1 md:hidden"
          aria-label="Voltar para as conversas"
          onClick={onBack}
        >
          <ArrowLeft />
        </Button>
        <button
          type="button"
          onClick={onToggleContact}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
        >
          <ContactAvatar
            name={conversation.sender.name}
            thumbnail={conversation.sender.thumbnail}
            seed={conversation.sender.id}
            className="size-10 text-sm"
          />
          <span className="min-w-0">
            <span className="block truncate text-base font-medium text-slate-900">{title}</span>
            <span className="block truncate text-[13px] text-slate-500">
              {statusLabel ? (
                <span
                  className={cn(
                    "font-medium",
                    conversation.awaitingReply && conversation.status === "open"
                      ? "text-amber-700"
                      : "text-slate-600"
                  )}
                >
                  {statusLabel}
                  {subtitle ? " · " : ""}
                </span>
              ) : null}
              {subtitle || (statusLabel ? "" : "Dados do contato")}
            </span>
          </span>
        </button>
        {protocol ? (
          <button
            type="button"
            onClick={contactOpen ? undefined : onToggleContact}
            className="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 font-mono text-xs font-medium text-primary"
          >
            {protocol}
          </button>
        ) : onOpenCase ? (
          <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={onOpenCase}>
            <FilePlus2 />
            <span className="max-sm:sr-only">Abrir atendimento</span>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Dados do contato"
          aria-pressed={contactOpen}
          className={cn("shrink-0 text-slate-600", contactOpen && "bg-primary/10 text-primary")}
          onClick={onToggleContact}
        >
          <Info />
        </Button>
      </header>
      <div
        className="min-h-0 flex-1 overflow-auto pt-2 pb-4"
        style={WALLPAPER}
        onScroll={(event) => {
          const box = event.currentTarget;
          followNewest.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        }}
      >
        {before !== null ? (
          <div className="flex justify-center py-2">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={() => void onLoadOlder()}
              className="rounded-full bg-white px-4 py-1.5 text-[13px] font-medium text-[#1f5fbf] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] hover:bg-slate-50 disabled:opacity-60"
            >
              {loadingOlder ? "Carregando..." : "Carregar mensagens anteriores"}
            </button>
          </div>
        ) : null}
        {loading && messages.length === 0 ? (
          <SystemNote>Carregando mensagens...</SystemNote>
        ) : null}
        {error ? <SystemNote tone="error">{error}</SystemNote> : null}
        {messages.map((message, index) => {
          const previous = index > 0 ? messages[index - 1] : undefined;
          const newDay =
            message.createdAt !== null &&
            (previous?.createdAt == null || !sameDay(previous.createdAt, message.createdAt));
          const firstOfGroup =
            newDay ||
            previous === undefined ||
            isOutgoing(previous) !== isOutgoing(message) ||
            previous.private !== message.private;
          return (
            <Fragment key={message.id}>
              {newDay && message.createdAt !== null ? (
                <div className="flex justify-center pt-3 pb-1">
                  <span className="rounded-lg bg-white px-3 py-1 text-[12.5px] text-slate-600 shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]">
                    {dayLabel(message.createdAt)}
                  </span>
                </div>
              ) : null}
              <MessageBubble message={message} firstOfGroup={firstOfGroup} />
            </Fragment>
          );
        })}
        <div ref={bottomRef} />
      </div>
      {canWrite && sendEnabled === false ? (
        <p className="shrink-0 bg-[#f0f3f8] px-4 pt-2.5 text-center text-xs text-slate-600">
          Envio desligado neste ambiente: aqui as conversas são só para leitura.
        </p>
      ) : null}
      {canWrite && sendEnabled !== false && !conversation.canReply ? (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-[#f0f3f8] px-4 pt-2.5 text-xs text-amber-900">
          <p>O cliente não escreveu nas últimas 24 h. O WhatsApp só aceita um modelo aprovado.</p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setDraftedTemplate(null);
              setTemplateOpen(true);
            }}
          >
            Enviar modelo
          </Button>
        </div>
      ) : null}
      {agentDraft && canWrite && sendEnabled !== false && agentDraft._id !== usedDraftId ? (
        <ReplyDraftCard
          key={agentDraft._id}
          draft={agentDraft}
          stale={newestIncomingId !== null && newestIncomingId > (agentDraft.lastMessageId ?? 0)}
          replyBlocked={!conversation.canReply}
          sending={sending}
          onUse={() => applyAgentDraft(agentDraft)}
        />
      ) : null}
      <form
        className="flex shrink-0 items-end gap-2 bg-[#f0f3f8] px-3 py-2.5 md:px-4"
        onSubmit={(event) => {
          event.preventDefault();
          void onSend();
        }}
      >
        <Textarea
          value={draft}
          onChange={(event) => onDraftChange(event.target.value)}
          placeholder={
            !canWrite
              ? "Sem permissão para responder"
              : sendEnabled === false
                ? "Envio desligado neste ambiente"
                : conversation.canReply
                  ? "Escreva a resposta..."
                  : "Resposta livre indisponível nesta conversa"
          }
          disabled={!canSend || sending}
          rows={1}
          aria-label="Mensagem"
          className="field-sizing-content max-h-36 min-h-[42px] resize-none rounded-lg border-0 bg-white px-3 py-[10px] text-[15px] shadow-none focus-visible:ring-0 disabled:bg-white md:text-[15px]"
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void onSend();
            }
          }}
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Enviar"
          title="Enviar (Enter)"
          disabled={!canSend || sending || !draft.trim()}
          className="size-[42px] shrink-0 rounded-full"
        >
          <SendHorizontal className="size-5" />
        </Button>
      </form>
      {templateOpen ? (
        <TemplateDialog
          conversationId={conversation.id}
          contactName={conversation.sender.name}
          initial={draftedTemplate ?? undefined}
          onClose={() => setTemplateOpen(false)}
          onSent={(sent) => {
            followNewest.current = true;
            setById((current) => mergeMessages(current, [sent]));
            setTemplateOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function SystemNote({ children, tone }: { children: ReactNode; tone?: "error" }) {
  return (
    <div className="flex justify-center px-[6%] py-2">
      <p
        className={cn(
          "rounded-lg px-3 py-1.5 text-center text-[12.5px] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]",
          tone === "error" ? "bg-rose-50 text-rose-800" : "bg-[#fff6d9] text-slate-700"
        )}
      >
        {children}
      </p>
    </div>
  );
}
