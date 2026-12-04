import {
  findTakeoffAgentModel,
  formatUsdFromCents,
  formatUsdFromMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import clsx from "clsx";
import { AlertTriangle, Loader2, MessageSquarePlus, Minimize2 } from "lucide-react";
import type { AgentStatus } from "../lib/account/convex";
import type { ChatContextStatus } from "../lib/agent/llm/compaction";
import { useStore } from "../store";

function formatTokenShort(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(".", ",")}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

/**
 * Status strip of the agent panel, under its header: the model, what the account used of the
 * month's budget and the context usage meter, with the button that compacts the conversation.
 */
export function AgentStatusStrip({
  agentStatus,
  contextStatus,
  canSend,
  busy,
  compacting,
}: {
  agentStatus: AgentStatus;
  contextStatus: ChatContextStatus | null;
  canSend: boolean;
  busy: boolean;
  compacting: boolean;
}) {
  const { compactAgentConversation } = useStore.getState();
  const modelMeta = findTakeoffAgentModel(agentStatus.model);
  return (
    <div className="flex flex-col gap-1.5 border-b border-neutral-800/80 bg-neutral-950/50 px-3 py-1.5 text-[11px] text-neutral-400">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-neutral-300">
          {modelMeta?.label ?? agentStatus.model}
        </span>
        <span
          className="shrink-0 font-mono"
          title={`Seu uso no mês (${agentStatus.month}): ${formatUsdFromMicroUsd(agentStatus.userUsedMicroUsd)}${agentStatus.userBudgetUsdCents > 0 ? ` de ${formatUsdFromCents(agentStatus.userBudgetUsdCents)}` : " (sem limite)"} · Empresa: ${formatUsdFromMicroUsd(agentStatus.companyUsedMicroUsd)}${agentStatus.companyBudgetUsdCents > 0 ? ` de ${formatUsdFromCents(agentStatus.companyBudgetUsdCents)}` : " (sem limite)"}`}
        >
          {formatUsdFromMicroUsd(agentStatus.userUsedMicroUsd)} /{" "}
          {agentStatus.userBudgetUsdCents > 0
            ? formatUsdFromCents(agentStatus.userBudgetUsdCents)
            : "Sem limite"}
        </span>
      </div>
      {contextStatus && (
        <div className="flex items-center gap-2">
          <div
            className="flex min-w-0 flex-1 items-center gap-1.5"
            title={`Contexto usado: ~${formatTokenShort(contextStatus.usedTokens)} de ${formatTokenShort(contextStatus.contextWindowTokens)} tokens (${contextStatus.percent}%)${contextStatus.measuredTokens ? " · medido no último turno" : " · estimado"} · ${contextStatus.activeMessages} mensagens ativas${contextStatus.compactedCount > 0 ? ` · ${contextStatus.compactedCount} compactadas` : ""}${contextStatus.priceTier ? ` · acima de ${formatTokenShort(contextStatus.priceTier.promptTokenThreshold)} tokens cada turno deste modelo custa ${contextStatus.priceTier.inputMultiplier.toLocaleString("pt-BR")}× mais, então o histórico é resumido antes` : ""}`}
          >
            <span
              className={clsx(
                "shrink-0 text-[10px]",
                contextStatus.health === "new_chat_suggested"
                  ? "font-semibold text-red-700"
                  : contextStatus.health === "compact_suggested"
                    ? "font-medium text-amber-700"
                    : "text-neutral-500",
              )}
            >
              Contexto
            </span>
            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-800">
              <div
                className={clsx(
                  "h-full rounded-full transition-all",
                  contextStatus.health === "new_chat_suggested"
                    ? "bg-red-500"
                    : contextStatus.health === "compact_suggested"
                      ? "bg-amber-500"
                      : "bg-violet-500",
                )}
                style={{ width: `${Math.max(4, contextStatus.percent)}%` }}
              />
            </div>
            <span
              className={clsx(
                "shrink-0 font-mono text-[10px]",
                contextStatus.health === "new_chat_suggested"
                  ? "font-semibold text-red-700"
                  : contextStatus.health === "compact_suggested"
                    ? "font-medium text-amber-700"
                    : "text-neutral-400",
              )}
            >
              {contextStatus.percent}% ({formatTokenShort(contextStatus.usedTokens)}/
              {formatTokenShort(contextStatus.contextWindowTokens)})
            </span>
          </div>
          {contextStatus.canCompact && canSend && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void compactAgentConversation()}
              title="Resumir mensagens antigas com a IA para liberar contexto"
              className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-violet-700 ring-1 ring-violet-400/60 hover:bg-violet-500/15 disabled:opacity-40"
            >
              {compacting ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <Minimize2 size={10} />
              )}
              {compacting ? "Compactando…" : "Compactar"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Context health banner of the agent panel: suggest compacting or opening a new chat. */
export function AgentContextBanner({ contextStatus }: { contextStatus: ChatContextStatus }) {
  const { compactAgentConversation, clearAgentConversation } = useStore.getState();
  return (
    <div
      className={clsx(
        "flex flex-col gap-1.5 border-t px-3 py-2 text-[11px]",
        contextStatus.health === "new_chat_suggested"
          ? "border-red-400/60 bg-red-500/10 text-red-800"
          : "border-amber-400/70 bg-amber-500/10 text-amber-800",
      )}
    >
      <div className="flex items-start gap-1.5">
        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span className="leading-snug">
          {contextStatus.health === "new_chat_suggested"
            ? `Contexto quase cheio (~${contextStatus.percent}%). Recomendamos abrir um novo chat — o agente continua lendo tudo o que já foi marcado na planta.`
            : `Histórico ficando longo (~${contextStatus.percent}% do contexto). Compacte a conversa para economizar tokens ou abra um novo chat.`}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {contextStatus.canCompact && (
          <button
            type="button"
            onClick={() => void compactAgentConversation()}
            className={clsx(
              "flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium",
              contextStatus.health === "compact_suggested"
                ? "bg-amber-600 text-white hover:bg-amber-700"
                : "bg-neutral-950 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800",
            )}
          >
            <Minimize2 size={11} />
            {contextStatus.health === "new_chat_suggested" ? "Compactar e continuar" : "Compactar"}
          </button>
        )}
        <button
          type="button"
          onClick={() => void clearAgentConversation()}
          className={clsx(
            "flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium",
            contextStatus.health === "new_chat_suggested"
              ? "bg-red-600 text-white hover:bg-red-700"
              : "bg-neutral-950 text-neutral-200 ring-1 ring-neutral-700 hover:bg-neutral-800",
          )}
        >
          <MessageSquarePlus size={11} />
          Abrir novo chat
        </button>
      </div>
    </div>
  );
}
