/**
 * The AI agent's pass over a takeoff as a workflow, in the form the editor and the backend
 * share: the phases in order, the tools each is offered and how many runs it gets, and the rule
 * that turns "where the takeoff stands" into "what happens next".
 *
 * The editor is the only one that can see the drawing and the takeoff, so it reports where the
 * takeoff stands (`TakeoffPassState`). Which phase runs, how many times, and when the pass
 * stops is decided by `decideTakeoffPassStep`: on the web by the backend's workflow, which owns
 * the pass; in an editor with no backend pass, by the same function run locally.
 *
 * It is plain data on purpose: the same shape can later come from the company's settings.
 */

export type TakeoffPassPhaseId = "reading" | "planning" | "marking" | "checking";

export interface TakeoffPassPhase {
  id: TakeoffPassPhaseId;
  /** The name the app shows. */
  label: string;
  /** What the phase is for, in one line, shown with the phase in the chat. */
  goal: string;
  /** Names of the agent tools offered in this phase; the others do not exist for it. */
  tools: readonly string[];
  /** Runs of this phase in one go of the pass before it stops as stuck. */
  maxAttempts: number;
}

/** What every phase needs: where it stands, the drawings and documents, the inventory, the notes. */
const BASE = [
  "get_memory",
  "get_takeoff",
  "get_workflow",
  "view_page",
  "read_text",
  "read_document",
  "update_inventory",
  "write_handoff",
] as const;

const MARKING = [
  ...BASE,
  "list_markings",
  "find_similar",
  "measure",
  "trace_line",
  "detect_room",
  "list_kits",
  "search_catalog",
  "create_item",
  "create_location",
  "add_markings",
  "add_kit_run",
  "create_duct_network",
  "add_duct_runs",
  "update_duct_runs",
  "get_duct_summary",
  "set_duct_settings",
  "create_vrf_system",
  "add_vrf_runs",
  "update_vrf_runs",
  "update_vrf_system",
  "get_vrf_summary",
  "set_vrf_settings",
  "update_markings",
  "remove_suggestions",
] as const;

/** What the final review points at and marking does not touch: a line, a location, a scale. */
const CHECK_FIXES = ["update_item", "update_location", "update_system", "set_scale"] as const;

export const TAKEOFF_PASS_PHASES: readonly TakeoffPassPhase[] = [
  {
    id: "reading",
    label: "Leitura",
    goal: "Ler todas as pranchas e anotar o inventário",
    tools: BASE,
    maxAttempts: 4,
  },
  {
    id: "planning",
    label: "Plano",
    goal: "Conferir a escala, definir locais, disciplinas e linhas, e pedir a aprovação",
    tools: [
      ...BASE,
      "list_markings",
      "measure",
      "set_scale",
      "detect_room",
      "create_location",
      "update_location",
      "list_kits",
      "search_catalog",
      "create_item",
      "update_item",
      "update_system",
      "create_duct_network",
      "get_duct_summary",
      "set_duct_settings",
      "create_vrf_system",
      "update_vrf_system",
      "get_vrf_summary",
      "set_vrf_settings",
      "remove_suggestions",
      "request_plan_approval",
    ],
    maxAttempts: 3,
  },
  {
    id: "marking",
    label: "Marcação",
    goal: "Marcar contagens e trechos até o inventário não ter pendências",
    tools: MARKING,
    maxAttempts: 4,
  },
  {
    id: "checking",
    label: "Conferência",
    goal: "Auditar o que foi marcado contra a planta, corrigir e fechar a conferência com o relatório",
    // finish_check is the exit of the phase, and of the pass: no other phase is offered it
    tools: [...MARKING, ...CHECK_FIXES, "review_takeoff", "finish_check", "propose_memory"],
    maxAttempts: 2,
  },
];

export const TAKEOFF_PASS_PHASE_IDS: readonly TakeoffPassPhaseId[] = TAKEOFF_PASS_PHASES.map(
  (p) => p.id,
);

/**
 * Runs of phases in one go, whatever the phase, for a marking of one unit: marking and checking
 * can hand back and forth. A marking of several units gets more (`takeoffPassMaxRuns`).
 */
export const TAKEOFF_PASS_MAX_RUNS = 10;

/**
 * Units of the marking the total of runs grows with. A takeoff has a handful of disciplines; the
 * cap keeps the total, and so what the backend's workflow records of a pass, bounded whatever an
 * editor reports.
 */
export const TAKEOFF_PASS_MAX_UNITS = 12;

/**
 * Plans sent back by the user ("Pedir ajustes") the total of runs grows with. Past these, a plan
 * sent back again spends the pass's own runs, which is what ends a plan that never gets approved.
 */
export const TAKEOFF_PASS_MAX_PLAN_REVISIONS = 3;

/**
 * Runs of phases a pass may make in one go, given how many units its marking has run (the one
 * about to run included): `TAKEOFF_PASS_MAX_RUNS` for one unit, plus the marking's `maxAttempts`
 * for each unit after the first, up to `TAKEOFF_PASS_MAX_UNITS` units. Each unit brings to the
 * total exactly the runs it may use itself, so a takeoff with five disciplines has the same slack
 * as one with a single discipline, and a unit that is never run (done from the start) adds none.
 *
 * A plan the user sent back does the same for the planning: it was the user who asked for those
 * runs, so each of the first `TAKEOFF_PASS_MAX_PLAN_REVISIONS` adds the planning's `maxAttempts`
 * and leaves the marking and the check the runs they had.
 */
export function takeoffPassMaxRuns(unitsRun: number, planRevisions = 0): number {
  const units = Math.min(TAKEOFF_PASS_MAX_UNITS, Math.max(1, Math.trunc(unitsRun) || 1));
  const revisions = Math.min(
    TAKEOFF_PASS_MAX_PLAN_REVISIONS,
    Math.max(0, Math.trunc(planRevisions) || 0),
  );
  return (
    TAKEOFF_PASS_MAX_RUNS +
    (units - 1) * takeoffPassPhase("marking").maxAttempts +
    revisions * takeoffPassPhase("planning").maxAttempts
  );
}

export function takeoffPassPhase(id: TakeoffPassPhaseId): TakeoffPassPhase {
  const phase = TAKEOFF_PASS_PHASES.find((p) => p.id === id);
  if (!phase) throw new Error(`no pass phase ${id}`);
  return phase;
}

/**
 * One unit of work of the marking: a discipline of the budget, marked in a conversation of its
 * own. The editor derives the units from the takeoff (the inventory and the lines it is tied to).
 */
export interface TakeoffPassUnit {
  /** The same while the discipline exists: the runs of the unit are counted under it. */
  id: string;
  /** The name the app shows: the discipline's. */
  label: string;
}

/**
 * The name of one run of a phase, as the apps show it: the phase and, for a run of the marking
 * made for one unit, the unit after it ("Marcação · Exaustão").
 */
export function takeoffPassRunLabel(phase: TakeoffPassPhaseId, unit?: string | null): string {
  const label = takeoffPassPhase(phase).label;
  const name = unit?.trim();
  return name ? `${label} · ${name}` : label;
}

/** How far one unit is, as the editor sees it on the takeoff. */
export interface TakeoffPassUnitProgress extends TakeoffPassUnit {
  /** Inventory entries of the unit that ask for a marking. */
  entries: number;
  /** Of those, the ones the takeoff already covers; the unit is done when it is all of them. */
  covered: number;
}

/** The marking as units, as the editor reports it with the state of the takeoff. */
export interface TakeoffPassMarking {
  /** The unit to run now, the first one not done; absent once every unit is done. */
  unit?: TakeoffPassUnit;
  /** Units not done yet, the one to run now included. */
  remaining: number;
  /** Every unit, in the order they run. */
  units: TakeoffPassUnitProgress[];
}

/** Where the takeoff stands, as the editor sees it: the first phase whose exit does not hold. */
export type TakeoffPassState =
  | {
      kind: "phase";
      phase: TakeoffPassPhaseId;
      /** What the phase still lacks; in the marking, what the unit to run still lacks. */
      missing: string[];
      /**
       * The units of the marking, from the phase that runs them on (marking, checking). Absent
       * before the plan is approved, and from an editor that marks everything in one conversation.
       */
      marking?: TakeoffPassMarking;
    }
  /** The plan was put to the user and waits for the answer. */
  | { kind: "approval" }
  | { kind: "done" };

/** Runs of each phase so far in this go of the pass; the marking's are the sum over its units. */
export type TakeoffPassAttempts = Partial<Record<TakeoffPassPhaseId, number>>;

/** Runs of one unit of the marking so far in this go of the pass. */
export interface TakeoffPassUnitRuns extends TakeoffPassUnit {
  attempts: number;
}

/** What happens next. */
export type TakeoffPassDecision =
  /** `unit`: the unit of the marking this run is for; `attempt` is then the unit's own count. */
  | { kind: "run"; phase: TakeoffPassPhaseId; attempt: number; unit?: TakeoffPassUnit }
  | { kind: "approval" }
  | { kind: "done" }
  /**
   * A phase used its runs, or the pass its total, and the exit still does not hold. In the
   * marking each unit has its own runs: `unit` is the one that used them up.
   */
  | { kind: "stuck"; phase: TakeoffPassPhaseId; missing: string[]; unit?: TakeoffPassUnit };

/**
 * The rule. A phase runs while its exit does not hold, up to its `maxAttempts`. The marking is
 * the exception in what it counts: it runs one unit at a time, and each unit has `maxAttempts`
 * runs of its own (`unitRuns`), so a discipline that does not get done is run again by itself
 * and costs the others nothing; a unit the check sends back goes on from the runs it already
 * used. Whatever the phase, the pass stops at `takeoffPassMaxRuns` runs in all, a total that
 * also grows with the plans the user sent back (`planRevisions`, which only the backend's pass
 * keeps: the editor's own driver starts a new count after each wait for the plan).
 *
 * A marking state with no unit (an editor from before the units) is counted per phase, as every
 * other phase is.
 */
export function decideTakeoffPassStep(
  state: TakeoffPassState,
  attempts: TakeoffPassAttempts,
  runs: number,
  unitRuns: readonly TakeoffPassUnitRuns[] = [],
  planRevisions = 0,
): TakeoffPassDecision {
  if (state.kind === "done") return { kind: "done" };
  if (state.kind === "approval") return { kind: "approval" };
  const phase = takeoffPassPhase(state.phase);
  const unit = phase.id === "marking" ? state.marking?.unit : undefined;
  const ofUnit = unit ? unitRuns.find((u) => u.id === unit.id) : undefined;
  const attempt = (unit ? (ofUnit?.attempts ?? 0) : (attempts[phase.id] ?? 0)) + 1;
  // the units the marking has run, with the one about to run: what the total grows with
  const unitsRun = unitRuns.filter((u) => u.attempts > 0).length + (unit && !ofUnit ? 1 : 0);
  const named = unit ? { unit: { id: unit.id, label: unit.label } } : {};
  if (attempt > phase.maxAttempts || runs >= takeoffPassMaxRuns(unitsRun, planRevisions)) {
    return { kind: "stuck", phase: phase.id, missing: state.missing, ...named };
  }
  return { kind: "run", phase: phase.id, attempt, ...named };
}

/** The runs a pass has made so far in one go: what a driver keeps between two decisions. */
export interface TakeoffPassTally {
  attempts: TakeoffPassAttempts;
  runs: number;
  unitRuns: TakeoffPassUnitRuns[];
}

export const emptyTakeoffPassTally = (): TakeoffPassTally => ({
  attempts: {},
  runs: 0,
  unitRuns: [],
});

/**
 * The tally once a decision is taken: a run counts for its phase, for the pass and, in the
 * marking, for its unit. Any other decision runs nothing. Both drivers (the backend's workflow
 * and the editor's own) count through here, so they cannot count differently.
 */
export function tallyTakeoffPassDecision(
  tally: TakeoffPassTally,
  decision: TakeoffPassDecision,
): TakeoffPassTally {
  if (decision.kind !== "run") return tally;
  const { phase, unit } = decision;
  return {
    attempts: { ...tally.attempts, [phase]: (tally.attempts[phase] ?? 0) + 1 },
    runs: tally.runs + 1,
    unitRuns: unit
      ? [
          ...tally.unitRuns.filter((u) => u.id !== unit.id),
          { id: unit.id, label: unit.label, attempts: decision.attempt },
        ]
      : tally.unitRuns,
  };
}

/**
 * What the plan held when a person approved it, as the editor saw it: the agent's summary and
 * how much it covered. The backend keeps it on the pass, so what was approved can be read later.
 */
export interface TakeoffPassPlanSnapshot {
  /** The agent's summary of the plan, as the user read it. */
  summary: string;
  locations: number;
  disciplines: number;
  /** Entries of the inventory (schedule rows and callouts). */
  inventory: number;
  /** Entries explained by a note instead of tied to a line or kit: left out of the marking. */
  notes: number;
}

/** Longest plan summary kept: what `request_plan_approval` takes in the editor. */
export const TAKEOFF_PASS_PLAN_SUMMARY_MAX = 6000;
/** Longest text of adjustments the user can send back with a plan. */
export const TAKEOFF_PASS_PLAN_FEEDBACK_MAX = 2000;

/** How one run of a phase ended, as the editor saw it. */
export interface TakeoffPassPhaseReport {
  /** completed: the model stopped by itself; the others end the pass here. */
  status: "completed" | "aborted" | "error" | "skipped";
  /** It ran out of turns or tokens before stopping, or said nothing at the end. */
  unfinished?: boolean;
  /** Names of the tools that ran without error. */
  tools: readonly string[];
}
