import clsx from "clsx";
import { Check, Play } from "lucide-react";
import { WORKFLOW_PHASES, type WorkflowPhase, type WorkflowStatus } from "../lib/agent/workflow";
import type { Project } from "../lib/types";
import { useStore } from "../store";
import { AgentMarkingUnits } from "./AgentMarkingUnits";

/**
 * Phases of the pass under way in the agent panel (see lib/agent/workflow.ts): the phase the
 * pass is at, the units of the marking under it, how far the inventory is, and the buttons that
 * go on with the pass or end it.
 */
export function AgentPassPhases({
  workflow,
  project,
  passPhase,
  busy,
  canContinue,
}: {
  workflow: WorkflowStatus;
  project: Project;
  /** The phase the app is running now; null between passes. */
  passPhase: WorkflowPhase | null;
  busy: boolean;
  /** The pass can go on from here: nothing runs, and no other tab or session drives it. */
  canContinue: boolean;
}) {
  const { runAgentPass, endAgentPass } = useStore.getState();
  // while the app drives the pass, the phase it is running; otherwise where the takeoff stands
  const phaseShown = passPhase ?? workflow.phase;
  const phaseAt = workflow.finished
    ? WORKFLOW_PHASES.length
    : WORKFLOW_PHASES.findIndex((p) => p.id === phaseShown);
  return (
    <div className="flex flex-col gap-1 border-b border-neutral-800/80 bg-neutral-950/50 px-3 py-1.5 text-[10px]">
      <ol aria-label="Fases da passada do agente" className="flex items-center gap-1">
        {WORKFLOW_PHASES.map((p, i) => (
          <li
            key={p.id}
            aria-current={i === phaseAt ? "step" : undefined}
            className={clsx(
              "flex min-w-0 flex-1 items-center justify-center gap-1 rounded px-1 py-0.5",
              i < phaseAt
                ? "text-emerald-600"
                : i === phaseAt
                  ? "bg-violet-500/15 font-semibold text-violet-700 ring-1 ring-violet-400/60"
                  : "text-neutral-500",
            )}
          >
            {i < phaseAt && <Check size={10} className="shrink-0" />}
            <span className="truncate">{p.label}</span>
          </li>
        ))}
      </ol>
      <AgentMarkingUnits project={project} phase={workflow.phase} />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-neutral-400">
          {workflow.finished
            ? "Passada concluída"
            : workflow.awaitingApproval
              ? "Plano aguardando a sua aprovação"
              : workflow.revisionRequested
                ? "Plano devolvido com ajustes"
                : `Inventário: ${workflow.inventory} ${workflow.inventory === 1 ? "linha" : "linhas"}${
                    workflow.pending > 0
                      ? ` · ${workflow.pending} ${workflow.pending === 1 ? "pendência" : "pendências"}`
                      : ""
                  }`}
        </span>
        {canContinue && (
          <button
            type="button"
            onClick={() => void runAgentPass()}
            title="O app retoma a passada da fase em que o takeoff está"
            className="flex shrink-0 items-center gap-1 rounded bg-violet-600 px-1.5 py-0.5 font-medium text-white hover:bg-violet-700"
          >
            <Play size={9} className="fill-current" />
            Continuar passada
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={endAgentPass}
          title="Encerrar a passada: as fases e o inventário saem do takeoff, as marcações ficam"
          className="shrink-0 rounded px-1.5 py-0.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100 disabled:opacity-30"
        >
          Encerrar passada
        </button>
      </div>
    </div>
  );
}
