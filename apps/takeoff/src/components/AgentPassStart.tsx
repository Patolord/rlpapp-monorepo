import { FolderOpen, Play } from "lucide-react";
import { useState } from "react";
import { MAX_BRIEF_TEXT } from "../lib/agent/workflow";
import { isNote } from "../lib/projectDocuments";
import { useStore } from "../store";

/**
 * Starts the full pass: the user's directions for it (every phase is told them) and whether they
 * want to approve the plan before the marking. The job's documents and notes are filed in the
 * takeoff's files (`FilesPanel`); this only says how many the agent will read. Left as it is, the
 * pass runs from the reading to the check without stopping, and the user follows it in the panel.
 */
export function AgentPassStart({ disabled }: { disabled: boolean }) {
  const [brief, setBrief] = useState("");
  const [reviewPlan, setReviewPlan] = useState(false);
  const documents = useStore((s) => s.project.documents);
  const { runAgentPass, setFilesOpen } = useStore.getState();
  const notes = (documents ?? []).filter(isNote).length;
  const files = (documents ?? []).length - notes;

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-neutral-800 bg-neutral-950/60 p-2">
      <button
        type="button"
        onClick={() => setFilesOpen(true)}
        title="Os documentos e as notas ficam nos arquivos do takeoff, à esquerda"
        className="flex items-center gap-1.5 rounded px-1 py-0.5 text-left text-[11px] leading-snug text-neutral-400 hover:bg-neutral-800 hover:text-neutral-200"
      >
        <FolderOpen size={12} className="shrink-0 text-neutral-500" />
        {files + notes === 0
          ? "Documentos e notas para a IA ler: nos arquivos do takeoff, à esquerda."
          : `A IA lê ${[
              files ? `${files} documento${files > 1 ? "s" : ""}` : "",
              notes ? `${notes} nota${notes > 1 ? "s" : ""}` : "",
            ]
              .filter(Boolean)
              .join(" e ")} dos arquivos do takeoff.`}
      </button>
      <label className="flex flex-col gap-1">
        <span className="text-[10px] font-medium uppercase tracking-wider text-neutral-500">
          Orientações para a IA (opcional)
        </span>
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          maxLength={MAX_BRIEF_TEXT}
          rows={3}
          placeholder="Ex.: só exaustão e TAE; ignorar a prancha 3; locais por pavimento"
          className="min-h-[3.5rem] resize-y rounded border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-xs text-neutral-100 placeholder:text-neutral-600 focus:border-violet-500/60 focus:outline-none"
        />
      </label>
      <label className="flex select-none items-center gap-1.5 text-[11px] text-neutral-400">
        <input
          type="checkbox"
          checked={reviewPlan}
          onChange={(e) => setReviewPlan(e.target.checked)}
          className="accent-violet-500"
        />
        Aprovar o plano antes da marcação
      </label>
      <button
        type="button"
        disabled={disabled}
        onClick={() => void runAgentPass({ brief, reviewPlan })}
        title={
          reviewPlan
            ? "O app conduz a passada em fases: leitura, plano (com a sua aprovação), marcação e conferência"
            : "O app conduz a passada em fases, do começo ao fim: leitura, plano, marcação e conferência. Você acompanha aqui e pode parar quando quiser."
        }
        className="select-none flex items-center justify-center gap-1.5 rounded-md bg-violet-600 px-2.5 py-2 text-xs font-medium text-white hover:bg-violet-700 disabled:bg-neutral-800 disabled:text-neutral-500"
      >
        <Play size={11} className="fill-current" />
        Fazer o levantamento completo
      </button>
    </div>
  );
}
