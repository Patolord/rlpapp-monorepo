/**
 * The pass as data: its phases in order, each with the tools it is offered and how many runs it
 * gets before the app stops and asks the user. This is the workflow the runner (runner.ts)
 * executes; what ends a phase is decided in code from the takeoff (`passStep` in workflow.ts),
 * and what a phase is told is its slice of the method (`buildPhaseSystemPrompt`).
 *
 * It is plain data on purpose: nothing here is a function, so the same shape can later come from
 * the company's settings instead of this file.
 */
import type { WorkflowPhase } from "../workflow";

export interface PassPhase {
  id: WorkflowPhase;
  /** The name the app shows. */
  label: string;
  /** What the phase is for, in one line, shown with the phase in the chat. */
  goal: string;
  /** Names of the tools offered in this phase (see tools.ts); the others do not exist for it. */
  tools: readonly string[];
  /** Runs of this phase in one go of the runner before it stops as stuck. */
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
  "create_vrf_system",
  "add_vrf_runs",
  "update_vrf_runs",
  "update_vrf_system",
  "get_vrf_summary",
  "update_markings",
  "remove_suggestions",
] as const;

export const PASS_PHASES: readonly PassPhase[] = [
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
    goal: "Rever o que foi marcado, rodar a revisão e escrever o relatório",
    tools: [...MARKING, "review_takeoff", "propose_memory"],
    maxAttempts: 2,
  },
];

export const passPhase = (id: WorkflowPhase): PassPhase => {
  const phase = PASS_PHASES.find((p) => p.id === id);
  if (!phase) throw new Error(`no pass phase ${id}`);
  return phase;
};
