import type { api } from "@rlpapp/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import {
  AlertCircle,
  Bot,
  Check,
  CheckCheck,
  Clock3,
  FileText,
  Lock,
} from "lucide-react";

import { clockTime } from "@/lib/atendimentos/chat-time";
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

/** Lado da conversa: o que sai da RLP (resposta, modelo, nota) fica à direita. */
export function isOutgoing(message: Message) {
  return message.messageType === "outgoing" || message.messageType === "template" || message.private;
}

export function DeliveryTicks({ status, className }: { status: string | null; className?: string }) {
  if (status === "failed") {
    return <AlertCircle aria-label="Não entregue" className={cn("size-4 text-rose-600", className)} />;
  }
  if (status === "read") {
    return <CheckCheck aria-label="Lida" className={cn("size-4 text-[#2f9be0]", className)} />;
  }
  if (status === "delivered") {
    return <CheckCheck aria-label="Entregue" className={cn("size-4 text-slate-400", className)} />;
  }
  if (status === "sent") {
    return <Check aria-label="Enviada" className={cn("size-4 text-slate-400", className)} />;
  }
  if (status === "progress") {
    return <Clock3 aria-label="Enviando" className={cn("size-3.5 text-slate-400", className)} />;
  }
  return null;
}

// Pontas do balão, como no WhatsApp: só na primeira mensagem de cada sequência.
function Tail({ side, className }: { side: "left" | "right"; className: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 8 13"
      className={cn(
        "absolute top-0 h-[13px] w-2",
        side === "left" ? "-left-2" : "-right-2",
        className
      )}
    >
      <path
        d={
          side === "left"
            ? "M1.533 3.568 8 12.193V1H2.812C1.042 1 .474 2.156 1.533 3.568z"
            : "M6.467 3.568 0 12.193V1h5.188C6.958 1 7.526 2.156 6.467 3.568z"
        }
        fill="currentColor"
      />
    </svg>
  );
}

export function MessageBubble({
  message,
  firstOfGroup,
}: {
  message: Message;
  firstOfGroup: boolean;
}) {
  const note = message.private;
  const automatic = message.messageType === "template";
  const outgoing = isOutgoing(message);
  const failed = message.status === "failed";
  const tone = note
    ? "bg-[#fff4d6] text-amber-950"
    : outgoing
      ? "bg-[#d7e6fd] text-slate-900"
      : "bg-white text-slate-900";
  const metaWidth = outgoing && !note ? "w-[68px]" : "w-[46px]";
  const tailTone = note ? "text-[#fff4d6]" : outgoing ? "text-[#d7e6fd]" : "text-white";

  return (
    <div
      className={cn(
        "flex px-[6%]",
        outgoing ? "justify-end" : "justify-start",
        firstOfGroup ? "mt-3" : "mt-0.5"
      )}
    >
      <div
        className={cn(
          "relative max-w-[min(85%,560px)] rounded-lg px-2 pt-1.5 pb-2 text-[14.2px] leading-[19px] shadow-[0_1px_0.5px_rgba(11,20,26,0.13)]",
          tone,
          firstOfGroup && (outgoing ? "rounded-tr-none" : "rounded-tl-none")
        )}
      >
        {firstOfGroup ? <Tail side={outgoing ? "right" : "left"} className={tailTone} /> : null}
        {note ? (
          <p className="mb-0.5 flex items-center gap-1 text-[11.5px] font-semibold text-amber-800">
            <Lock className="size-3" />
            Nota interna · o cliente não vê
          </p>
        ) : automatic ? (
          <p className="mb-0.5 flex items-center gap-1 text-[11.5px] font-semibold text-[#1f5fbf]">
            <Bot className="size-3" />
            Mensagem automática
          </p>
        ) : null}
        {message.attachments.length > 0 ? (
          <ul className="mb-1 space-y-1.5">
            {message.attachments.map((attachment, index) => (
              <li key={attachment.id ?? index}>
                <Attachment attachment={attachment} />
              </li>
            ))}
          </ul>
        ) : null}
        {message.content ? (
          <p className="whitespace-pre-wrap break-words">
            {message.content}
            {/* Espaço para a hora, que fica no canto do balão. */}
            {failed ? null : <span aria-hidden className={cn("inline-block", metaWidth)} />}
          </p>
        ) : failed ? null : (
          <span aria-hidden className={cn("block h-3", metaWidth)} />
        )}
        {failed ? (
          <p className="mt-1 flex items-start gap-1 rounded-md bg-rose-50 px-2 py-1 text-xs font-medium text-rose-800">
            <AlertCircle className="mt-0.5 size-3 shrink-0" />
            <span>
              Não entregue no WhatsApp
              {message.errorMessage ? `: ${message.errorMessage}` : ""}. O cliente não recebeu.
            </span>
          </p>
        ) : null}
        <span
          className={cn(
            "flex items-center justify-end gap-1 text-[11px] leading-none tabular-nums",
            failed ? "mt-1.5" : "absolute right-2 bottom-1",
            note ? "text-amber-700" : "text-slate-500"
          )}
        >
          {message.createdAt ? clockTime(message.createdAt) : ""}
          {outgoing && !note ? <DeliveryTicks status={message.status} /> : null}
        </span>
      </div>
    </div>
  );
}

function Attachment({ attachment }: { attachment: Message["attachments"][number] }) {
  const label = `${attachmentLabel(attachment.fileType)}${
    attachment.extension ? ` .${attachment.extension}` : ""
  }`;
  if (attachment.dataUrl && attachment.fileType === "audio") {
    return (
      <audio
        controls
        preload="none"
        src={attachment.dataUrl}
        aria-label={label}
        className="h-10 w-[260px] max-w-full"
      />
    );
  }
  if (attachment.dataUrl && attachment.fileType === "image") {
    return (
      <a href={attachment.dataUrl} target="_blank" rel="noreferrer" className="-mx-1 -mt-0.5 block">
        <img
          src={attachment.dataUrl}
          alt="Imagem enviada na conversa"
          className="max-h-64 rounded-md object-cover"
          loading="lazy"
        />
      </a>
    );
  }
  const body = (
    <>
      <FileText className="size-7 shrink-0 text-[#1f5fbf]" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{label}</span>
        {attachment.dataUrl ? (
          <span className="block text-xs text-slate-500">Abrir arquivo</span>
        ) : null}
      </span>
    </>
  );
  return attachment.dataUrl ? (
    <a
      href={attachment.dataUrl}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-[220px] items-center gap-2 rounded-md bg-black/[0.04] px-2.5 py-2 hover:bg-black/[0.07]"
    >
      {body}
    </a>
  ) : (
    <div className="flex min-w-[220px] items-center gap-2 rounded-md bg-black/[0.04] px-2.5 py-2">
      {body}
    </div>
  );
}
