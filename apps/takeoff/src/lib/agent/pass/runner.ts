/**
 * Runs a pass as a workflow. The editor is the only one that can see the drawing and the
 * takeoff, so this loop reports where the takeoff stands (`passStep`), asks the driver what to do
 * next, runs the phase it is told to as one bounded conversation with that phase's prompt and
 * tools, and reports how it ended. The model works inside a phase; it never chooses the phase or
 * declares it finished. The marking is run one unit at a time (a discipline of the budget, see
 * markingUnits.ts): each run of it is the conversation of one unit, told which, and a unit that
 * does not get done is run again by itself.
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
  emptyTakeoffPassTally,
  type TakeoffPassDecision,
  type TakeoffPassPhaseReport,
  type TakeoffPassState,
  type TakeoffPassUnit,
  tallyTakeoffPassDecision,
} from "@rlpapp/shared/takeoff/agentPass";
import { documentsKickoff } from "../../projectDocuments";
import type { Project } from "../../types";
import { unitKickoff } from "../markingUnits";
import { passStep, type WorkflowPhase } from "../workflow";
import { type PassPhase, passPhase } from "./phases";
import { serverReadingKickoff } from "./serverReadingApply";

/** How one run of a phase ended, as the caller saw it. */
export type PhaseTurn = TakeoffPassPhaseReport;

export interface PhaseRun {
  phase: PassPhase;
  /**
   * The unit of the marking this run is for (markingUnits.ts): the marking runs one unit per
   * conversation. Absent in the other phases.
   */
  unit?: TakeoffPassUnit;
  /** 1 for the first run of the phase in this pass; in the marking, of the unit. */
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
  let tally = emptyTakeoffPassTally();
  return {
    async decide(state) {
      const decision = decideTakeoffPassStep(state, tally.attempts, tally.runs, tally.unitRuns);
      // counted with the function the backend counts with: per phase and, in the marking, per unit
      tally = tallyTakeoffPassDecision(tally, decision);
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
  /**
   * A phase used its runs and its exit still does not hold. In the marking the runs are each
   * unit's own: `unit` is the one that used them up.
   */
  | { status: "stuck"; phase: WorkflowPhase; missing: string[]; unit?: TakeoffPassUnit };

/** What stopped a stuck pass, as the user is told: the phase, or the unit of the marking. */
export function stuckSummary(outcome: Extract<PassOutcome, { status: "stuck" }>): string {
  const phase = passPhase(outcome.phase);
  const what = outcome.unit
    ? `A marcação de ${outcome.unit.label} não terminou`
    : `A fase ${phase.label} não terminou`;
  const missing = outcome.missing.slice(0, 3).join(" · ");
  return `${what} depois de ${phase.maxAttempts} rodadas. Falta: ${missing}`;
}

/**
 * What the phase is told when it starts: where the pass stands and what the app finds missing.
 * A run of the marking is for one unit: it is named, with its entries still open and nothing of
 * the other units (`missing` is already the unit's own).
 */
export function phaseKickoff(
  phase: PassPhase,
  attempt: number,
  missing: readonly string[],
  project: Project,
  unit?: TakeoffPassUnit,
): string {
  const workflow = project.aiWorkflow;
  const lines = [
    `Fase da passada: ${phase.label} (${phase.id}). ${phase.goal}.`,
    // what the user said when starting the pass holds for every phase
    workflow?.brief
      ? `Orientações do usuário para esta passada (valem para todas as fases):\n"""\n${workflow.brief}\n"""`
      : "",
    // the documents beside the drawings: named in every phase, read with read_document
    documentsKickoff(project),
    unit ? unitKickoff(project, unit) : "",
    attempt > 1
      ? `Esta é a ${attempt}ª rodada ${unit ? "desta unidade" : "desta fase"}: continue do ponto em que o takeoff está, sem refazer o que já foi feito.`
      : "",
    missing.length > 0 ? `O que o app ainda encontra faltando:\n- ${missing.join("\n- ")}` : "",
    // the server read part of the sheets before this conversation: what it left to read
    phase.id === "reading" ? serverReadingKickoff(project) : "",
    phase.id !== "reading" && workflow?.checkpoint?.status === "approved"
      ? `${workflow.checkpoint.auto ? "Plano da passada" : "Plano aprovado pelo usuário"}:\n${workflow.checkpoint.summary}`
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
      return {
        status: "stuck",
        phase: decision.phase,
        missing: decision.missing,
        ...(decision.unit ? { unit: decision.unit } : {}),
      };
    }
    const phase = passPhase(decision.phase);
    // `missing` is the unit's own when the run is for the unit the state named, which it is
    // unless the driver answers for another (then the kickoff's list of open entries stands alone)
    const sameUnit =
      state.kind === "phase" && (!decision.unit || state.marking?.unit?.id === decision.unit.id);
    const missing = state.kind === "phase" && sameUnit ? state.missing : [];
    const turn = await deps.runPhase({
      phase,
      ...(decision.unit ? { unit: decision.unit } : {}),
      attempt: decision.attempt,
      kickoff: phaseKickoff(phase, decision.attempt, missing, deps.project(), decision.unit),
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
