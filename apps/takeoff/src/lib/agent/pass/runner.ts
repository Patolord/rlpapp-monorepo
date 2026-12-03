/**
 * Runs a pass as a workflow: the code here decides the next phase from the takeoff, runs it as
 * one bounded conversation with that phase's prompt and tools, checks what it left and goes on,
 * stopping where a person decides (the plan's approval) or where a phase does not get done. The
 * model works inside a phase; it never chooses the phase or declares it finished.
 *
 * How a phase is actually run (the model call, the chat, the run's bookkeeping) is the caller's:
 * `runPhase` is injected, so this loop is the same in the app and under test.
 */
import type { Project } from "../../types";
import { finishPass, passStep, type WorkflowPhase, workflowGaps } from "../workflow";
import { type PassPhase, passPhase } from "./phases";

/** How one run of a phase ended, as the caller saw it. */
export interface PhaseTurn {
  /** completed: the model stopped by itself; the others end the pass here. */
  status: "completed" | "aborted" | "error" | "skipped";
  /** It ran out of turns or tokens before stopping, or said nothing at the end. */
  unfinished?: boolean;
  /** Names of the tools that ran without error. */
  tools: readonly string[];
}

export interface PhaseRun {
  phase: PassPhase;
  /** 1 for the first run of the phase in this go of the runner. */
  attempt: number;
  /** The user message that opens the phase's conversation: the phase and what is missing. */
  kickoff: string;
}

export interface PassDeps {
  project(): Project;
  commit(mutate: (p: Project) => Project): void;
  runPhase(run: PhaseRun): Promise<PhaseTurn>;
  now?(): number;
}

export type PassOutcome =
  /** Every phase is done. */
  | { status: "done" }
  /** The plan waits for the user: the pass goes on when it is approved. */
  | { status: "awaiting_approval" }
  /** A run was stopped, failed or could not start. */
  | { status: "stopped"; phase: WorkflowPhase; reason: PhaseTurn["status"] }
  /** A phase used its runs and its exit still does not hold. */
  | { status: "stuck"; phase: WorkflowPhase; missing: string[] };

/** Runs of phases in one go, whatever the phase: marking and checking can hand back and forth. */
export const MAX_PASS_RUNS = 10;

/** What the phase is told when it starts: where the pass stands and what the app finds missing. */
export function phaseKickoff(
  phase: PassPhase,
  attempt: number,
  missing: readonly string[],
  project: Project,
): string {
  const workflow = project.aiWorkflow;
  const lines = [
    `Fase da passada: ${phase.label} (${phase.id}). ${phase.goal}.`,
    attempt > 1
      ? `Esta é a ${attempt}ª rodada desta fase: continue do ponto em que o takeoff está, sem refazer o que já foi feito.`
      : "",
    missing.length > 0 ? `O que o app ainda encontra faltando:\n- ${missing.join("\n- ")}` : "",
    phase.id !== "reading" && workflow?.checkpoint?.status === "approved"
      ? `Plano aprovado pelo usuário:\n${workflow.checkpoint.summary}`
      : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

export async function runPass(deps: PassDeps): Promise<PassOutcome> {
  const now = deps.now ?? Date.now;
  const attempts = new Map<WorkflowPhase, number>();
  for (let runs = 0; ; runs++) {
    const step = passStep(deps.project());
    if (step.kind === "done") return { status: "done" };
    if (step.kind === "approval") return { status: "awaiting_approval" };
    const phase = passPhase(step.phase);
    const attempt = (attempts.get(phase.id) ?? 0) + 1;
    if (attempt > phase.maxAttempts || runs >= MAX_PASS_RUNS) {
      return { status: "stuck", phase: phase.id, missing: step.missing };
    }
    attempts.set(phase.id, attempt);
    const turn = await deps.runPhase({
      phase,
      attempt,
      kickoff: phaseKickoff(phase, attempt, step.missing, deps.project()),
    });
    if (turn.status !== "completed") {
      return { status: "stopped", phase: phase.id, reason: turn.status };
    }
    // the last phase has no state of its own to show it ran: the review having run, and the
    // model having stopped by itself with its report, is what closes the pass. A gap it left
    // in the inventory sends the pass back to marking, and the check runs again after it.
    if (
      phase.id === "checking" &&
      !turn.unfinished &&
      turn.tools.includes("review_takeoff") &&
      workflowGaps(deps.project()).length === 0
    ) {
      deps.commit((p) => finishPass(p, now()));
    }
  }
}
