import { isTakeoffAgentRunPurpose } from "@rlpapp/shared/takeoff/agentRunPurpose";
import clsx from "clsx";
import { AlertCircle, AlertTriangle, Check, Copy, Loader2, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TranscriptMessage, TranscriptToolItem } from "../lib/agent/llm/transcript";
import { useStore } from "../store";

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for non-secure or restricted webviews.
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function CopyTextButton({ text, label = "Copiar mensagem" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const onCopy = () => {
    void copyToClipboard(text).then((ok) => {
      if (!ok) {
        useStore.getState().setStatus("Não foi possível copiar");
        return;
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      title={copied ? "Copiado" : label}
      aria-label={copied ? "Copiado" : label}
      className={clsx(
        "select-none flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] transition hover:bg-neutral-800 hover:text-neutral-200 focus-visible:opacity-100",
        copied
          ? "text-emerald-600 opacity-100"
          : "text-neutral-500 opacity-60 group-hover:opacity-100",
      )}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? "Copiado" : "Copiar"}
    </button>
  );
}

function ToolActivityRow({ item }: { item: TranscriptToolItem }) {
  return (
    <div className="flex items-start gap-1.5 text-[11px] leading-snug text-neutral-400">
      {item.status === "running" ? (
        <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-violet-400" />
      ) : item.status === "error" ? (
        <AlertCircle size={12} className="mt-0.5 shrink-0 text-amber-400" />
      ) : (
        <Check size={12} className="mt-0.5 shrink-0 text-emerald-400" />
      )}
      <span className={clsx("min-w-0 cursor-text", item.status === "error" && "text-amber-300/90")}>
        {item.status === "running" ? item.label : (item.summary ?? item.label)}
      </span>
    </div>
  );
}

/**
 * One message of the agent's chat in the panel: the user's, the agent's (its tool activity, its
 * text and the notice a run left, with Continuar), or the marker the app writes to open a phase
 * of a pass or a task.
 */
export function MessageBubble({
  message,
  isStreaming,
  canContinue,
  onContinue,
}: {
  message: TranscriptMessage;
  isStreaming: boolean;
  canContinue: boolean;
  onContinue: () => void;
}) {
  if (message.role === "user" && message.phase) {
    // written by the app to open a phase of a pass, or a task of its own outside the pass (the
    // lessons of a review): a marker in the chat, not a user's message
    const ofPass = !isTakeoffAgentRunPurpose(message.phase.id);
    return (
      <div
        title={message.text}
        className="select-none flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-violet-700"
      >
        <span className="h-px flex-1 bg-violet-300/70" />
        <span>
          {ofPass ? "Fase: " : ""}
          {message.phase.label}
          {message.phase.attempt > 1 ? ` · ${message.phase.attempt}ª rodada` : ""}
        </span>
        <span className="h-px flex-1 bg-violet-300/70" />
      </div>
    );
  }
  if (message.role === "user") {
    return (
      <div className="group flex flex-col items-end gap-0.5">
        <div className="max-w-[88%] cursor-text whitespace-pre-wrap break-words rounded-lg bg-orange-500/15 px-3 py-2 text-xs text-neutral-100 ring-1 ring-orange-400/30">
          {message.text}
        </div>
        {message.text && <CopyTextButton text={message.text} />}
      </div>
    );
  }

  const tools = message.tools ?? [];
  return (
    <div className="flex flex-col gap-1.5">
      {tools.length > 0 && (
        <div className="flex flex-col gap-1 rounded-md border border-neutral-800 bg-neutral-950/70 px-2.5 py-2">
          {tools.map((t) => (
            <ToolActivityRow key={t.id} item={t} />
          ))}
        </div>
      )}
      {message.text ? (
        <div className="group flex flex-col items-start gap-0.5">
          <div className="w-full cursor-text whitespace-pre-wrap break-words rounded-lg bg-neutral-800/70 px-3 py-2 text-xs leading-relaxed text-neutral-100 ring-1 ring-neutral-700/60">
            {message.text}
          </div>
          {!isStreaming && <CopyTextButton text={message.text} label="Copiar resposta" />}
        </div>
      ) : isStreaming ? (
        <div className="flex items-center gap-1.5 px-1 text-[11px] text-neutral-400">
          <Loader2 size={12} className="animate-spin text-violet-600" />
          Analisando a planta…
        </div>
      ) : null}
      {message.notice && !isStreaming && (
        <div
          className={clsx(
            "flex flex-col gap-1.5 rounded-md border px-2.5 py-2 text-[11px]",
            message.notice.kind === "error"
              ? "border-red-400/60 bg-red-500/10 text-red-700"
              : message.notice.kind === "warning"
                ? "border-amber-400/70 bg-amber-500/10 text-amber-800"
                : "border-neutral-700 bg-neutral-800/60 text-neutral-300",
          )}
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="cursor-text leading-snug">{message.notice.text}</span>
          </div>
          {message.notice.canContinue && canContinue && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onContinue}
                className="select-none flex items-center gap-1 rounded bg-violet-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-violet-700"
              >
                <Play size={10} className="fill-current" />
                Continuar
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
