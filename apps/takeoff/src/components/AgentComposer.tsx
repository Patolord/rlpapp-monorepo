import { SendHorizontal, Square } from "lucide-react";
import { useStore } from "../store";

/**
 * Composer of the agent panel: the message box (Enter sends) and the button that sends the
 * message or, while the agent is busy, stops it.
 */
export function AgentComposer({
  draft,
  onDraftChange,
  canSend,
  busy,
  compacting,
  onSubmit,
}: {
  draft: string;
  onDraftChange: (draft: string) => void;
  canSend: boolean;
  busy: boolean;
  compacting: boolean;
  onSubmit: () => void;
}) {
  const { stopAgentRun } = useStore.getState();
  return (
    <div className="border-t border-neutral-800 p-2.5">
      <div className="flex items-end gap-1.5 rounded-lg border border-neutral-700 bg-neutral-950 p-1.5 focus-within:border-violet-500/60">
        <textarea
          rows={2}
          value={draft}
          disabled={!canSend || busy}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSubmit();
            }
          }}
          placeholder={
            compacting
              ? "Compactando histórico…"
              : canSend
                ? "Peça algo sobre esta planta… (Enter envia)"
                : "Agente indisponível no momento"
          }
          className="max-h-32 min-h-[2.75rem] min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-xs text-neutral-100 placeholder:text-neutral-500 focus:outline-none disabled:opacity-50"
        />
        {busy ? (
          <button
            type="button"
            onClick={stopAgentRun}
            title="Interromper agente"
            aria-label="Interromper agente"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-red-500/20 text-red-700 ring-1 ring-red-500/40 hover:bg-red-500/30"
          >
            <Square size={13} className="fill-current" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!canSend || !draft.trim()}
            onClick={() => onSubmit()}
            title="Enviar mensagem"
            aria-label="Enviar mensagem"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-600 text-white hover:bg-violet-500 disabled:bg-neutral-800 disabled:text-neutral-500"
          >
            <SendHorizontal size={14} />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-[10px] text-neutral-500">
        Marcações da IA entram como sugestão — revise antes de aprovar.
      </p>
    </div>
  );
}
