import { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useAction } from "convex/react";
import { Paperclip, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

type Conversation = FunctionReturnType<
  typeof api.whatsapp.listAccountConversations
>["conversations"][number];
type Message = FunctionReturnType<typeof api.whatsapp.listAccountMessages>["messages"][number];

const POLL_MS = 5000;

function attachmentLabel(fileType: string | null) {
  if (fileType === "audio") return "Áudio";
  if (fileType === "image") return "Imagem";
  if (fileType === "video") return "Vídeo";
  if (fileType === "location") return "Localização";
  return "Anexo";
}

function messageTime(ts: number | null) {
  if (!ts) return "";
  return new Date(ts).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConversationThread({
  conversation,
  canWrite,
}: {
  conversation: Conversation;
  canWrite: boolean;
}) {
  const listMessages = useAction(api.whatsapp.listAccountMessages);
  const sendMessage = useAction(api.whatsapp.sendAccountMessage);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setMessages([]);
    setLoading(true);
    const load = async (force: boolean) => {
      if (!force && document.visibilityState === "hidden") return;
      try {
        const result = await listMessages({ conversationId: conversation.id });
        if (cancelled) return;
        setMessages(result.messages.filter((row) => row.messageType !== "activity"));
        setError(result.message);
      } catch (caught) {
        if (cancelled) return;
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
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function onSend() {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    try {
      const sent = await sendMessage({ conversationId: conversation.id, content });
      setMessages((current) => [...current, sent]);
      setDraft("");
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
        </p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-4">
        {loading && messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">Carregando mensagens...</p>
        ) : null}
        {error ? <p className="text-sm text-rose-700">{error}</p> : null}
        {messages.map((message) => {
          const outgoing = message.messageType === "outgoing";
          return (
            <div
              key={message.id}
              className={cn("flex", outgoing ? "justify-end" : "justify-start")}
            >
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm",
                  outgoing
                    ? "rounded-br-md bg-slate-900 text-white"
                    : "rounded-bl-md border border-slate-200 bg-white text-slate-800"
                )}
              >
                {message.content ? <p className="whitespace-pre-wrap">{message.content}</p> : null}
                {message.attachments.length > 0 ? (
                  <ul className="mt-1 space-y-1.5">
                    {message.attachments.map((attachment, index) => (
                      <li key={attachment.id ?? index} className="space-y-1 text-xs">
                        <span className="flex items-center gap-1.5 opacity-90">
                          <Paperclip className="size-3" />
                          {attachmentLabel(attachment.fileType)}
                          {attachment.extension ? ` .${attachment.extension}` : ""}
                        </span>
                        {attachment.dataUrl && attachment.fileType === "audio" ? (
                          <audio controls preload="none" src={attachment.dataUrl} className="h-9 max-w-[260px]" />
                        ) : null}
                        {attachment.dataUrl && attachment.fileType === "image" ? (
                          <a href={attachment.dataUrl} target="_blank" rel="noreferrer">
                            <img
                              src={attachment.dataUrl}
                              alt="Imagem enviada na conversa"
                              className="max-h-48 rounded-lg object-cover"
                              loading="lazy"
                            />
                          </a>
                        ) : null}
                        {attachment.dataUrl &&
                        attachment.fileType !== "audio" &&
                        attachment.fileType !== "image" ? (
                          <a
                            href={attachment.dataUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline underline-offset-2"
                          >
                            Abrir arquivo
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className={cn("mt-1 text-[10px] tabular-nums", outgoing ? "text-white/70" : "text-slate-400")}>
                  {messageTime(message.createdAt)}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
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
            onChange={(event) => setDraft(event.target.value)}
            placeholder={canWrite ? "Escreva a resposta…" : "Sem permissão para responder"}
            disabled={!canWrite || sending}
            rows={2}
            className="min-h-[52px] resize-none bg-[#f7f8fc]"
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void onSend();
              }
            }}
          />
          <Button type="submit" disabled={!canWrite || sending || !draft.trim()}>
            <Send />
            Enviar
          </Button>
        </div>
      </form>
    </div>
  );
}
