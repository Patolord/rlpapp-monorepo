/**
 * Runs a pass as a workflow. The editor is the only one that can see the drawing and the
 * takeoff, so this loop reports where the takeoff stands (`passStep`), asks the driver what to do
 * next, runs the phase it is told to as one bounded conversation with that phase's prompt and
 * tools, and reports how it ended. The model works inside a phase; it never chooses the phase or
 * declares it finished.
 *
 * Who decides is the driver. On the web it is the backend's workflow, which owns the pass
 * (serverDriver.ts): the runs are counted there, the approval is an event there, and the pass
 * survives a reloaded page. With no backend pass (the desktop app, the tests) the same rule runs
 * here (`localPassDriver`).
 *
 * How a phase is actually run (the model call, the chat, the run's bookkeeping) is the caller's:
 * `runPhase` is injected, so this loop is the same in the app and under test.
 */
import {
  decideTakeoffPassStep,
  type TakeoffPassAttempts,
  type TakeoffPassDecision,
  type TakeoffPassPhaseReport,
  type TakeoffPassState,
} from "@rlpapp/shared/takeoff/agentPass";
import type { Project } from "../../types";
import { passStep, type WorkflowPhase } from "../workflow";
import { type PassPhase, passPhase } from "./phases";

/** How one run of a phase ended, as the caller saw it. */
export type PhaseTurn = TakeoffPassPhaseReport;

export interface PhaseRun {
  phase: PassPhase;
  /** 1 for the first run of the phase in this pass. */
  attempt: number;
  /** The user message that opens the phase's conversation: the phase and what is missing. */
  kickoff: string;
  /** The backend's pass this run belongs to, when it drives one: the run is filed under it. */
  passId?: string;
}

/** Decides what the pass does next, from where the takeoff stands. */
export interface PassDriver {
  /** The backend's pass, when there is one. */
  readonly passId?: string;
  decide(state: TakeoffPassState): Promise<TakeoffPassDecision>;
  /** How the run the last decision asked for ended. */
  report(turn: PhaseTurn): Promise<void>;
}

/** The rule run in the editor, for a pass no backend drives. */
export function localPassDriver(): PassDriver {
  const attempts: TakeoffPassAttempts = {};
  let runs = 0;
  return {
    async decide(state) {
      const decision = decideTakeoffPassStep(state, attempts, runs);
      if (decision.kind === "run") {
        attempts[decision.phase] = decision.attempt;
        runs++;
      }
      return decision;
    },
    async report() {},
  };
}

/** The loop only reads the takeoff: what changes it is the tools a phase calls. */
export interface PassDeps {
  project(): Project;
  runPhase(run: PhaseRun): Promise<PhaseTurn>;
  driver: PassDriver;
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
    // the plan came back from the user: what they asked for is the reason this phase runs again
    phase.id === "planning" && workflow?.planRevision
      ? [
          `O usuário não aprovou o plano e pediu estes ajustes:\n"""\n${workflow.planRevision.feedback}\n"""`,
          workflow.planRevision.summary
            ? `Plano que ele recebeu:\n${workflow.planRevision.summary}`
            : "",
          "Aplique os ajustes, mantenha o resto do plano como estava e apresente o plano de novo com request_plan_approval.",
        ]
          .filter(Boolean)
          .join("\n\n")
      : "",
  ];
  return lines.filter(Boolean).join("\n\n");
}

export async function runPass(deps: PassDeps): Promise<PassOutcome> {
  for (;;) {
    const state = passStep(deps.project());
    const decision = await deps.driver.decide(state);
    if (decision.kind === "done") return { status: "done" };
    if (decision.kind === "approval") return { status: "awaiting_approval" };
    if (decision.kind === "stuck") {
      return { status: "stuck", phase: decision.phase, missing: decision.missing };
    }
    const phase = passPhase(decision.phase);
    const missing = state.kind === "phase" ? state.missing : [];
    const turn = await deps.runPhase({
      phase,
      attempt: decision.attempt,
      kickoff: phaseKickoff(phase, decision.attempt, missing, deps.project()),
      ...(deps.driver.passId ? { passId: deps.driver.passId } : {}),
    });
    // Nothing is inferred here from how the run went or which tools it called: every phase
    // leaves its exit on the takeoff, and `passStep` reads it on the next turn of this loop.
    // The last one too: the check is over when finish_check took its closing, and a check that
    // stopped without it is run again, or reported as stuck.
    await deps.driver.report(turn);
    if (turn.status !== "completed") {
      return { status: "stopped", phase: phase.id, reason: turn.status };
    }
  }
}
