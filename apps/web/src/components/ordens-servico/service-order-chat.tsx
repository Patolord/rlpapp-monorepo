import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { Loader2, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { shortDateTime } from "@/lib/engenharia/service-orders";
import { getErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

/** Conversa da OS entre o escritório e o técnico. O cliente não vê. */
export function ServiceOrderChat({
  orderId,
  canWrite,
}: {
  orderId: Id<"serviceOrders">;
  canWrite: boolean;
}) {
  const messages = useQuery(api.serviceOrders.messages, { orderId });
  const postMessage = useMutation(api.serviceOrders.postMessage);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  const count = messages?.length ?? 0;
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [count]);

  async function handleSend() {
    if (!text.trim()) return;
    setSending(true);
    try {
      await postMessage({ orderId, text });
      setText("");
    } catch (error) {
      toast.error(getErrorMessage(error, "Não foi possível enviar a mensagem"));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="flex flex-col rounded-xl border bg-card">
      <h2 className="border-b px-4 py-3 text-base font-semibold">Conversa com o técnico</h2>
      <div ref={listRef} className="max-h-96 min-h-24 space-y-3 overflow-y-auto p-4">
        {messages === undefined ? (
          <p className="text-sm text-muted-foreground">Carregando a conversa…</p>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma mensagem. O que for escrito aqui chega como aviso no celular do técnico.
          </p>
        ) : (
          messages.map((message) => (
            <div key={message._id} className={cn("flex", message.mine && "justify-end")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-lg px-3 py-2 text-sm",
                  message.mine ? "bg-primary/10" : "bg-muted"
                )}
              >
                <p className="text-xs text-muted-foreground">
                  {message.mine ? "Você" : message.authorName} · {shortDateTime(message.createdAt)}
                </p>
                <p className="break-words whitespace-pre-wrap">{message.text}</p>
              </div>
            </div>
          ))
        )}
      </div>
      {canWrite ? (
        <form
          className="flex items-end gap-2 border-t p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSend();
          }}
        >
          <Textarea
            aria-label="Mensagem"
            placeholder="Escreva uma mensagem"
            rows={2}
            maxLength={2000}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!sending) void handleSend();
              }
            }}
          />
          <Button type="submit" size="icon" aria-label="Enviar" disabled={sending || !text.trim()}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
