import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { AlertTriangle, Bot, Lock, Paperclip } from "lucide-react";

import { cn } from "@/lib/utils";

export type Message = FunctionReturnType<
  typeof api.whatsapp.listAccountMessages
>["messages"][number];

export function attachmentLabel(fileType: string | null) {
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

export function MessageBubble({ message }: { message: Message }) {
  const note = message.private;
  const automatic = message.messageType === "template";
  const outgoing = message.messageType === "outgoing" || automatic || note;
  const failed = message.status === "failed";
  return (
    <div className={cn("flex", outgoing ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm",
          note
            ? "rounded-br-md border border-dashed border-amber-300 bg-amber-50 text-amber-950"
            : outgoing
              ? "rounded-br-md bg-slate-900 text-white"
              : "rounded-bl-md border border-slate-200 bg-white text-slate-800",
          failed && "ring-2 ring-rose-400"
        )}
      >
        {note ? (
          <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            <Lock className="size-3" />
            Nota interna · o cliente não vê
          </p>
        ) : automatic ? (
          <p className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-white/70">
            <Bot className="size-3" />
            Mensagem automática
          </p>
        ) : null}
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
                  <audio
                    controls
                    preload="none"
                    src={attachment.dataUrl}
                    className="h-9 max-w-[260px]"
                  />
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
        {failed ? (
          <p className="mt-1.5 flex items-start gap-1 rounded-md bg-rose-50 px-2 py-1 text-xs font-medium text-rose-800">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" />
            <span>
              Não entregue no WhatsApp
              {message.errorMessage ? `: ${message.errorMessage}` : ""}. O cliente não recebeu.
            </span>
          </p>
        ) : null}
        <p
          className={cn(
            "mt-1 text-[10px] tabular-nums",
            note ? "text-amber-700" : outgoing ? "text-white/70" : "text-slate-400"
          )}
        >
          {messageTime(message.createdAt)}
        </p>
      </div>
    </div>
  );
}
