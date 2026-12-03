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

/** What every phase needs: where it stands, the drawings, the inventory, the notes. */
const BASE = [
  "get_memory",
  "get_takeoff",
  "get_workflow",
  "view_page",
  "read_text",
  "update_inventory",
  "write_handoff",
] as const;

const MARKING = [
  ...BASE,
  "list_markings",
  "find_similar",
  "measure",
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

/** Runs of phases in one go, whatever the phase: marking and checking can hand back and forth. */
export const TAKEOFF_PASS_MAX_RUNS = 10;

export function takeoffPassPhase(id: TakeoffPassPhaseId): TakeoffPassPhase {
  const phase = TAKEOFF_PASS_PHASES.find((p) => p.id === id);
  if (!phase) throw new Error(`no pass phase ${id}`);
  return phase;
}

/** Where the takeoff stands, as the editor sees it: the first phase whose exit does not hold. */
export type TakeoffPassState =
  | { kind: "phase"; phase: TakeoffPassPhaseId; missing: string[] }
  /** The plan was put to the user and waits for the answer. */
  | { kind: "approval" }
  | { kind: "done" };

/** Runs of each phase so far in this go of the pass. */
export type TakeoffPassAttempts = Partial<Record<TakeoffPassPhaseId, number>>;

/** What happens next. */
export type TakeoffPassDecision =
  | { kind: "run"; phase: TakeoffPassPhaseId; attempt: number }
  | { kind: "approval" }
  | { kind: "done" }
  /** A phase used its runs, or the pass its total, and the exit still does not hold. */
  | { kind: "stuck"; phase: TakeoffPassPhaseId; missing: string[] };

export function decideTakeoffPassStep(
  state: TakeoffPassState,
  attempts: TakeoffPassAttempts,
  runs: number,
): TakeoffPassDecision {
  if (state.kind === "done") return { kind: "done" };
  if (state.kind === "approval") return { kind: "approval" };
  const phase = takeoffPassPhase(state.phase);
  const attempt = (attempts[phase.id] ?? 0) + 1;
  if (attempt > phase.maxAttempts || runs >= TAKEOFF_PASS_MAX_RUNS) {
    return { kind: "stuck", phase: phase.id, missing: state.missing };
  }
  return { kind: "run", phase: phase.id, attempt };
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
