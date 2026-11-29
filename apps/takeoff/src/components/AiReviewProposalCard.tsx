import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, Crosshair, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { AiReviewPart } from "../lib/aiReviewPlan";
import { useStore } from "../store";
import { focusAiTarget } from "./AiReviewFocus";

type ProposalPart = Extract<AiReviewPart, { kind: "proposal" }>;

/**
 * Review card for one pending AI edit/delete proposal (`AiProposal`): shows the proposed action,
 * summary, AI reason, expandable details, canvas focus shortcut and confirm/discard buttons.
 */
export function AiReviewProposalCard({ part }: { part: ProposalPart }) {
  const { acceptAiSuggestions, rejectAiSuggestions } = useStore.getState();
  const [expanded, setExpanded] = useState(false);

  const isDelete = part.action === "delete";
  const canExpand = part.details.length > 0;
  const focusIds = part.highlightIds;

  return (
    <div
      className={clsx(
        "rounded-lg border transition-colors",
        isDelete
          ? "border-red-500/40 bg-red-950/20 hover:border-red-500/60"
          : "border-violet-500/40 bg-violet-950/20 hover:border-violet-500/60",
      )}
    >
      <div className="flex items-start gap-2 px-2.5 py-2">
        {canExpand ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="mt-0.5 shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200"
            title={expanded ? "Recolher detalhes" : "Ver detalhes"}
            aria-label={expanded ? "Recolher detalhes" : "Ver detalhes"}
          >
            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
        ) : (
          <span className="mt-1 inline-block w-4 shrink-0" />
        )}

        <button
          type="button"
          onClick={() =>
            focusAiTarget(part.focusTarget, focusIds.length > 0 ? { selectIds: focusIds } : {})
          }
          className="min-w-0 flex-1 text-left"
          title="Focar e selecionar esta proposta na planta"
        >
          <div className="flex items-center gap-1.5">
            {isDelete ? (
              <Trash2 size={13} className="shrink-0 text-red-400" />
            ) : (
              <Pencil size={13} className="shrink-0 text-violet-400" />
            )}
            <span className="truncate font-medium text-neutral-100">{part.title}</span>
            <span
              className={clsx(
                "shrink-0 rounded px-1 py-0 text-[9px] font-semibold uppercase",
                isDelete ? "bg-red-500/20 text-red-300" : "bg-violet-500/20 text-violet-300",
              )}
            >
              {isDelete ? "Excluir" : "Alterar"}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-neutral-400">
            <span className="font-mono text-neutral-200">{part.summary}</span>
          </div>
          {part.reason && <div className="mt-1 text-[11px] text-neutral-400">{part.reason}</div>}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {(part.focusTarget || focusIds.length > 0) && (
            <button
              type="button"
              onClick={() =>
                focusAiTarget(part.focusTarget, {
                  selectIds: focusIds.length > 0 ? focusIds : undefined,
                  selectTool: focusIds.length > 0,
                })
              }
              title="Focar na planta"
              aria-label={`Focar ${part.title}`}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
            >
              <Crosshair size={13} />
            </button>
          )}
          <button
            type="button"
            onClick={() => acceptAiSuggestions(part.ids)}
            title={
              isDelete
                ? "Confirmar exclusão proposta pela IA"
                : "Confirmar alteração proposta pela IA"
            }
            aria-label={`Aceitar ${part.title}`}
            className="rounded p-1 text-emerald-700 hover:bg-emerald-500/15 hover:text-emerald-800"
          >
            <Check size={14} />
          </button>
          <button
            type="button"
            onClick={() => rejectAiSuggestions(part.ids)}
            title="Descartar proposta da IA sem alterar nada"
            aria-label={`Descartar ${part.title}`}
            className="rounded p-1 text-neutral-400 hover:bg-red-500/15 hover:text-red-400"
          >
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="divide-y divide-neutral-800 border-t border-neutral-800 bg-neutral-800/25">
          {part.details.map((line, idx) => (
            <div key={`${idx}:${line}`} className="px-3 py-1.5 text-[11px] text-neutral-300">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
