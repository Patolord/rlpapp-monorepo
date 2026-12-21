import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useAction } from "convex/react";
import { Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/errors";

import { type Message, MessageBubble } from "./message-bubble";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];

const POLL_MS = 5000;

function mergeMessages(current: Map<number, Message>, incoming: Message[]) {
  const next = new Map(current);
  for (const message of incoming) {
    if (message.messageType !== "activity") next.set(message.id, message);
  }
  return next;
}

/** Montado com `key` igual ao ID da conversa: trocar de conversa recomeça o estado. */
export function ConversationThread({
  conversation,
  inboxName,
  canWrite,
  sendEnabled,
  onRead,
  draft,
  onDraftChange,
}: {
  conversation: Conversation;
  inboxName: string | null;
  canWrite: boolean;
  sendEnabled: boolean | null;
  onRead: (conversationId: number) => void;
  draft: string;
  onDraftChange: (draft: string) => void;
}) {
  const listMessages = useAction(api.whatsapp.listAccountMessages);
  const sendMessage = useAction(api.whatsapp.sendAccountMessage);
  const markRead = useAction(api.whatsapp.markAccountConversationRead);
  const [byId, setById] = useState<Map<number, Message>>(() => new Map());
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  // Só acompanha mensagens novas quem já está no fim; quem subiu para ler fica onde está.
  const followNewest = useRef(true);

  const messages = useMemo(
    () => [...byId.values()].sort((a, b) => a.id - b.id),
    [byId]
  );
  const canSend = canWrite && conversation.canReply && sendEnabled !== false;
  const newestId = messages.length > 0 ? messages[messages.length - 1]?.id : null;
  const oldestId = messages[0]?.id ?? null;
  const newestIncomingId =
    messages.filter((message) => message.messageType === "incoming").at(-1)?.id ?? null;

  // Abrir a conversa (e receber mensagem do cliente com ela aberta) conta como lida.
  useEffect(() => {
    if (sendEnabled === false || document.visibilityState === "hidden") return;
    markRead({ conversationId: conversation.id })
      .then((marked) => {
        if (marked) onRead(conversation.id);
      })
      .catch(() => {});
  }, [conversation.id, newestIncomingId, sendEnabled, markRead, onRead]);

  useEffect(() => {
    let cancelled = false;
    let first = true;
    let generation = 0;
    const load = async (force: boolean) => {
      if (!force && document.visibilityState === "hidden") return;
      const request = ++generation;
      try {
        const result = await listMessages({ conversationId: conversation.id });
        if (cancelled || request !== generation) return;
        setById((current) => mergeMessages(current, result.messages));
        if (first) setHasOlder(result.hasOlder);
        first = false;
        setError(result.message);
      } catch (caught) {
        if (cancelled || request !== generation) return;
        setError(getErrorMessage(caught, "Não foi possível carregar as mensagens."));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load(true);
    const timer = window.setInterval(() => void load(false), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [conversation.id, listMessages]);

  useEffect(() => {
    if (newestId !== null && followNewest.current) {
      bottomRef.current?.scrollIntoView({ block: "end" });
    }
  }, [newestId]);

  async function onLoadOlder() {
    if (oldestId === null || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const result = await listMessages({ conversationId: conversation.id, before: oldestId });
      setById((current) => mergeMessages(current, result.messages));
      setHasOlder(result.hasOlder);
      if (result.message) toast.error(result.message);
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

  return (
    <div className="flex min-h-0 flex-col border-r border-slate-100 bg-[#fbfbfd]">
      <div className="shrink-0 border-b border-slate-100 bg-white px-4 py-3">
        <p className="font-semibold text-slate-900">
          {conversation.sender.name ?? "Conversa"}
        </p>
        <p className="text-xs text-slate-500">
          {conversation.sender.phoneNumber ?? "Sem telefone"}
          {inboxName ? ` · recebida em ${inboxName}` : ""}
        </p>
      </div>
      <div
        className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4"
        onScroll={(event) => {
          const box = event.currentTarget;
          followNewest.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
        }}
      >
        {hasOlder ? (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingOlder}
              onClick={() => void onLoadOlder()}
            >
              {loadingOlder ? "Carregando..." : "Carregar mensagens anteriores"}
            </Button>
          </div>
        ) : null}
        {loading && messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">Carregando mensagens...</p>
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} />
        ))}
        <div ref={bottomRef} />
      </div>
      {canWrite && sendEnabled === false ? (
        <p className="shrink-0 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Envio desligado neste ambiente: aqui as conversas são só para leitura.
        </p>
      ) : null}
      {canWrite && sendEnabled !== false && !conversation.canReply ? (
        <p className="shrink-0 border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Fora da janela de 24 horas do WhatsApp: o cliente não escreveu nas últimas 24 h. Responda
          pelo Chatwoot com um modelo aprovado.
        </p>
      ) : null}
      <form
        className="shrink-0 border-t border-slate-100 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void onSend();
        }}
      >
        <div className="flex items-end gap-2">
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
            rows={2}
            className="min-h-[52px] resize-none bg-[#f7f8fc]"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void onSend();
              }
            }}
          />
          <Button type="submit" disabled={!canSend || sending || !draft.trim()}>
            <Send />
            Enviar
          </Button>
        </div>
      </form>
    </div>
  );
}
