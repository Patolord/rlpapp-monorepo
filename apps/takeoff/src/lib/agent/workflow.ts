/**
 * The agent's pass as a workflow the app tracks, instead of an order of work the model only
 * reads: reading the sheets into an inventory, a plan a person approves, marking, checking. The
 * state lives in the takeoff (`Project.aiWorkflow`), so it survives a compacted conversation, a
 * new chat and a reopened file; the phase is derived from that state and the takeoff, never set
 * by the model. One gate is enforced here: once a pass has started, quantities are refused until
 * the plan is approved. Pure: the tools (workflowTools.ts) and the store commit the results.
 */
import {
  TAKEOFF_PASS_PLAN_FEEDBACK_MAX,
  type TakeoffPassMarking,
} from "@rlpapp/shared/takeoff/agentPass";
import {
  type AiHandoffPhase,
  type AiInventoryEntry,
  type AiInventoryOrigin,
  type AiPassClosing,
  type AiPlanCheckpoint,
  type AiWorkflow,
  newId,
  type Project,
} from "../types";
import type { CoverageGap } from "./coverage";
import { markingState, markingUnits } from "./markingUnits";
import { inventoryGaps } from "./scope";
import { type AgentTool, ToolError } from "./toolTypes";

export type WorkflowPhase = "reading" | "planning" | "marking" | "checking";

/** The phases in order, with the name the app shows. */
export const WORKFLOW_PHASES: readonly { id: WorkflowPhase; label: string }[] = [
  { id: "reading", label: "Leitura" },
  { id: "planning", label: "Plano" },
  { id: "marking", label: "Marcação" },
  { id: "checking", label: "Conferência" },
];

/** Tools that mark quantities: refused while a started pass has no approved plan. */
export const PLAN_GATED_TOOLS: readonly string[] = [
  "add_markings",
  "add_kit_run",
  "add_duct_runs",
  "add_vrf_runs",
];

export const MAX_INVENTORY_ENTRIES = 400;
export const MAX_INVENTORY_TEXT = 300;
export const MAX_PLAN_SUMMARY = 6000;
export const MAX_HANDOFF_TEXT = 4000;
export const MAX_BRIEF_TEXT = 2000;
export const MAX_CLOSING_REPORT = 8000;
export const MAX_JUSTIFICATION_TEXT = 400;
export const MAX_PLAN_FEEDBACK = TAKEOFF_PASS_PLAN_FEEDBACK_MAX;

const planApproved = (workflow: AiWorkflow | undefined): boolean =>
  workflow?.checkpoint?.status === "approved";

/**
 * Whether the app approves the plan of this pass by itself, as soon as it is ready: unless the
 * user who started the pass chose to approve it (`AiWorkflow.reviewPlan`).
 */
export const appApprovesPlan = (project: Project): boolean => !project.aiWorkflow?.reviewPlan;

/** What a pass keeps of how the user started it, through a restart of its inventory. */
const startChoices = (
  workflow: AiWorkflow | undefined,
): Pick<AiWorkflow, "brief" | "reviewPlan"> => ({
  ...(workflow?.brief ? { brief: workflow.brief } : {}),
  ...(workflow?.reviewPlan ? { reviewPlan: true } : {}),
});

/** What the saved inventory still lacks on the takeoff (see scope.ts); empty with no inventory. */
export function workflowGaps(project: Project): CoverageGap[] {
  const inventory = project.aiWorkflow?.inventory ?? [];
  return inventory.length === 0 ? [] : inventoryGaps(project, inventory);
}

/**
 * Where the pass is, from what exists: reading until the reading is closed (its handoff note,
 * an inventory entry tied to a line or kit, or a plan, waiting or sent back), planning until a
 * person approves the plan, marking while the inventory has gaps, then checking. Null when no
 * pass was started (the agent is doing a small request, or none).
 */
export function workflowPhase(project: Project): WorkflowPhase | null {
  const workflow = project.aiWorkflow;
  if (!workflow) return null;
  if (!planApproved(workflow)) {
    const planned =
      workflow.checkpoint ||
      workflow.planRevision ||
      workflow.handoffs?.reading ||
      workflow.inventory.some((e) => e.itemId || e.kitId);
    return planned ? "planning" : "reading";
  }
  return workflowGaps(project).length > 0 ? "marking" : "checking";
}

export interface WorkflowStatus {
  phase: WorkflowPhase;
  /** The plan was put to the user and waits for the answer. */
  awaitingApproval: boolean;
  /** The user sent the plan back with adjustments, and no new plan was put up yet. */
  revisionRequested: boolean;
  /** Entries in the inventory. */
  inventory: number;
  /** Entries or lines the inventory still asks for (see `workflowGaps`). */
  pending: number;
  /** The pass went through its last phase. */
  finished: boolean;
}

export function workflowStatus(project: Project): WorkflowStatus | null {
  const phase = workflowPhase(project);
  if (!phase) return null;
  return {
    phase,
    awaitingApproval: project.aiWorkflow?.checkpoint?.status === "requested",
    revisionRequested: phase === "planning" && project.aiWorkflow?.planRevision !== undefined,
    inventory: project.aiWorkflow?.inventory.length ?? 0,
    pending: workflowGaps(project).length,
    finished: project.aiWorkflow?.finishedAt !== undefined,
  };
}

/** A change to one inventory entry: no id adds it; `null` clears an optional field. */
export interface InventoryChange {
  id?: string;
  source?: string;
  itemId?: string | null;
  /** Checked against the catalog by the caller: this module only sees the takeoff. */
  kitId?: string | null;
  quantity?: number | null;
  note?: string | null;
  /** Where it was read; its page and region are checked against the PDF by the caller. */
  origin?: AiInventoryOrigin | null;
}

/**
 * Add, change and remove inventory entries, starting the pass when there is none. `restart`
 * begins a new pass: the inventory is emptied and the plan needs approval again (what the user
 * said when starting the pass stays).
 *
 * A plan a person approves is the inventory they saw, so changing it afterwards reopens the plan
 * (`reopened`): while the answer is awaited, any change does, since the user would approve a
 * summary that no longer holds; once approved, a change of scope does (an entry added, or tied
 * to another line or kit). Quantities and notes corrected while marking do not: each marking is
 * reviewed by itself. A plan the app approved by itself (`appApprovesPlan`) is never reopened.
 */
export function updateInventory(
  project: Project,
  changes: readonly InventoryChange[],
  opts: { remove?: readonly string[]; restart?: boolean } = {},
): { project: Project; touched: AiInventoryEntry[]; reopened: boolean } {
  const current: AiWorkflow = opts.restart
    ? { inventory: [], ...startChoices(project.aiWorkflow) }
    : (project.aiWorkflow ?? { inventory: [] });
  const gone = new Set(opts.remove ?? []);
  const inventory = current.inventory.filter((e) => !gone.has(e.id));
  for (const id of gone) {
    if (!current.inventory.some((e) => e.id === id)) {
      throw new ToolError(`No inventory entry has the id ${id}. See get_workflow.`);
    }
  }
  const touched: AiInventoryEntry[] = [];
  let scopeChanged = false;
  for (const [i, change] of changes.entries()) {
    const at = change.id ? inventory.findIndex((e) => e.id === change.id) : -1;
    if (change.id && at < 0) {
      throw new ToolError(`entries[${i}]: no inventory entry has the id ${change.id}.`);
    }
    const base: AiInventoryEntry | null = at >= 0 ? inventory[at] : null;
    const source = change.source?.trim() || base?.source;
    if (!source) throw new ToolError(`entries[${i}] needs "source": what the sheet says.`);
    if (change.itemId && !project.items.some((item) => item.id === change.itemId)) {
      throw new ToolError(
        `entries[${i}]: no line has the id ${change.itemId}. Use the item_id create_item returned.`,
      );
    }
    const pick = <T>(next: T | null | undefined, kept: T | undefined): T | undefined =>
      next === undefined ? kept : (next ?? undefined);
    if (change.itemId && change.kitId) {
      throw new ToolError(
        `entries[${i}]: an entry is quantified by a line (item_id) or by a kit (kit_id), not both.`,
      );
    }
    // tying the entry to one unties it from the other: with both set, the kit would be ignored
    const itemId = change.kitId ? undefined : pick(change.itemId, base?.itemId);
    const kitId = change.itemId ? undefined : pick(change.kitId, base?.kitId);
    const quantity = pick(change.quantity, base?.quantity);
    const note = pick(change.note, base?.note)?.trim();
    const drawingId = change.origin?.drawingId;
    if (drawingId && !project.drawings.some((d) => d.id === drawingId)) {
      throw new ToolError(`entries[${i}]: no drawing has the id ${drawingId}. See get_takeoff.`);
    }
    const origin = pick(change.origin, base?.origin);
    const entry: AiInventoryEntry = {
      id: base?.id ?? newId(),
      source: source.slice(0, MAX_INVENTORY_TEXT),
      ...(itemId ? { itemId } : {}),
      ...(kitId ? { kitId } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(note ? { note: note.slice(0, MAX_INVENTORY_TEXT) } : {}),
      ...(origin ? { origin } : {}),
    };
    const retied =
      (entry.itemId && entry.itemId !== base?.itemId) ||
      (entry.kitId && entry.kitId !== base?.kitId);
    if (!base || retied) scopeChanged = true;
    if (at >= 0) inventory[at] = entry;
    else inventory.push(entry);
    touched.push(entry);
  }
  if (inventory.length > MAX_INVENTORY_ENTRIES) {
    throw new ToolError(
      `The inventory holds at most ${MAX_INVENTORY_ENTRIES} entries: group identical rows with a quantity.`,
    );
  }
  const status = current.checkpoint?.status;
  // where an entry was read is not part of what the user approves
  const plan = (entries: readonly AiInventoryEntry[]) =>
    JSON.stringify(entries.map(({ origin: _where, ...asked }) => asked));
  const same = plan(inventory) === plan(current.inventory);
  // a plan the app approved by itself was seen by no one: a wider scope is the agent's to mark,
  // and does not send the pass back to planning
  const reopened =
    status === "requested"
      ? !same
      : status === "approved" && scopeChanged && !current.checkpoint?.auto;
  // a wider scope is a pass under way again, whatever it had finished: the closing of the check
  // goes with it, since it was given for a scope that no longer holds
  const { checkpoint, finishedAt, closing, ...rest } = current;
  const stillFinished = finishedAt !== undefined && !scopeChanged;
  return {
    project: {
      ...project,
      aiWorkflow: {
        ...rest,
        inventory,
        ...(checkpoint && !reopened ? { checkpoint } : {}),
        ...(stillFinished ? { finishedAt } : {}),
        ...(stillFinished && closing ? { closing } : {}),
      },
    },
    touched,
    reopened,
  };
}

/**
 * Why the plan cannot be put to the user yet: the earlier phases leave things on the takeoff,
 * and a plan without them is not one. Empty when it can.
 */
export function planBlockers(project: Project): string[] {
  const inventory = project.aiWorkflow?.inventory ?? [];
  const blockers: string[] = [];
  if (inventory.length === 0) {
    blockers.push(
      "The inventory is empty: read the sheets and record every schedule row and callout with update_inventory.",
    );
  }
  if (!project.drawings.some((d) => d.pages.some((p) => p?.scale))) {
    blockers.push("No page has a scale: set it with set_scale and check it with measure.");
  }
  if (project.locations.length === 0) {
    blockers.push("There is no location: create the rooms or zones with create_location.");
  }
  // a kit's lines are created when its run is marked: a plan made of kits has none yet
  if (project.items.length === 0 && !inventory.some((e) => e.kitId)) {
    blockers.push(
      "There is no budget line: create the lines with create_item, or tie the inventory to kits (kit_id).",
    );
  }
  const listed = (entries: readonly AiInventoryEntry[]) => {
    const shown = entries.slice(0, 8).map((e) => `"${e.source}" (${e.id})`);
    return `${shown.join(", ")}${entries.length > shown.length ? "..." : ""}`;
  };
  const loose = inventory.filter((e) => !e.itemId && !e.kitId && !e.note);
  if (loose.length > 0) {
    blockers.push(
      `${loose.length} inventory ${loose.length === 1 ? "entry has" : "entries have"} neither the line or kit that will quantify it nor a note saying why not: ${listed(loose)}. Set item_id, kit_id or note with update_inventory.`,
    );
  }
  // a line deleted after the entry was tied to it: the plan would point at nothing
  const lines = new Set(project.items.map((item) => item.id));
  const orphans = inventory.filter((e) => e.itemId && !lines.has(e.itemId));
  if (orphans.length > 0) {
    blockers.push(
      `${orphans.length} inventory ${orphans.length === 1 ? "entry is" : "entries are"} tied to a line that no longer exists: ${listed(orphans)}. Tie ${orphans.length === 1 ? "it" : "them"} to a current line or kit with update_inventory.`,
    );
  }
  return blockers;
}

/**
 * Put the plan to the user; `auto` approves it at once, for a run with no one to ask.
 * `requestedBy` says which agent asked, so the approval continues that one and no other.
 */
export function requestPlanApproval(
  project: Project,
  summary: string,
  now: number,
  opts: { auto?: boolean; requestedBy?: AiPlanCheckpoint["requestedBy"] } = {},
): Project {
  const { auto = false, requestedBy } = opts;
  const blockers = planBlockers(project);
  if (blockers.length > 0) {
    throw new ToolError(`The plan is not ready to be approved:\n- ${blockers.join("\n- ")}`);
  }
  // a new plan answers the adjustments the user asked for: they leave with it
  const {
    finishedAt: _reopened,
    closing: _closed,
    planRevision: _answered,
    ...kept
  } = project.aiWorkflow ?? { inventory: [] };
  return {
    ...project,
    aiWorkflow: {
      ...kept,
      checkpoint: {
        status: auto ? "approved" : "requested",
        summary: summary.slice(0, MAX_PLAN_SUMMARY),
        requestedAt: now,
        ...(requestedBy ? { requestedBy } : {}),
        ...(auto ? { approvedAt: now, auto: true } : {}),
      },
    },
  };
}

/** The user's approval of the plan waiting; the same project when none waits. */
export function approvePlan(project: Project, now: number): Project {
  const workflow = project.aiWorkflow;
  if (workflow?.checkpoint?.status !== "requested") return project;
  return {
    ...project,
    aiWorkflow: {
      ...workflow,
      checkpoint: { ...workflow.checkpoint, status: "approved", approvedAt: now },
    },
  };
}

/**
 * The user sending the plan back instead of approving it: the plan stops waiting, nothing is
 * recorded as approved, and what they asked to change is kept for the planning phase, which
 * reads it (get_workflow, the phase's first message) and puts a new plan up. The same project
 * when no plan waits or nothing was asked.
 */
export function requestPlanRevision(project: Project, feedback: string, now: number): Project {
  const workflow = project.aiWorkflow;
  const text = feedback.trim().slice(0, MAX_PLAN_FEEDBACK);
  if (workflow?.checkpoint?.status !== "requested" || !text) return project;
  const { checkpoint, ...rest } = workflow;
  return {
    ...project,
    aiWorkflow: {
      ...rest,
      planRevision: { feedback: text, requestedAt: now, summary: checkpoint.summary },
    },
  };
}

/** Start a pass with nothing read yet, so its gate holds from the first call. */
/** What the user says when starting a pass (see `AiWorkflow`). */
export interface PassStart {
  /** Directions for every phase. */
  brief?: string;
  /** Approve the plan before the marking, instead of the app approving it. */
  reviewPlan?: boolean;
}

/**
 * Start a pass on the takeoff, with what the user said when starting it. A pass under way is
 * kept as it is, with the choices it was started with.
 */
export function startPass(project: Project, opts: PassStart = {}): Project {
  if (project.aiWorkflow) return project;
  const brief = opts.brief?.trim().slice(0, MAX_BRIEF_TEXT);
  return {
    ...project,
    aiWorkflow: {
      inventory: [],
      ...(brief ? { brief } : {}),
      ...(opts.reviewPlan ? { reviewPlan: true } : {}),
    },
  };
}

/** Keep what a phase leaves for the next; the reading note is also what closes the reading. */
export function saveHandoff(project: Project, phase: AiHandoffPhase, text: string): Project {
  const workflow = project.aiWorkflow ?? { inventory: [] };
  return {
    ...project,
    aiWorkflow: {
      ...workflow,
      handoffs: { ...workflow.handoffs, [phase]: text.trim().slice(0, MAX_HANDOFF_TEXT) },
    },
  };
}

/**
 * The check closed the pass: when, with which report, and which gaps of the review it left open
 * with a reason. Only finish_check gets here, once the review took the closing (finishCheck.ts);
 * closing again replaces the earlier one. The same project when no pass is under way.
 */
export function finishPass(project: Project, now: number, closing: AiPassClosing): Project {
  const workflow = project.aiWorkflow;
  if (!workflow) return project;
  return {
    ...project,
    aiWorkflow: {
      ...workflow,
      finishedAt: now,
      closing: {
        report: closing.report.trim().slice(0, MAX_CLOSING_REPORT),
        justified: closing.justified.map((j) => ({
          ...j,
          reason: j.reason.trim().slice(0, MAX_JUSTIFICATION_TEXT),
        })),
      },
    },
  };
}

/** What the app does next with a pass it drives (see pass/runner.ts). */
export type PassStep =
  /** `marking`: the units of the marking (markingUnits.ts), once the plan is approved. */
  | { kind: "phase"; phase: WorkflowPhase; missing: string[]; marking?: TakeoffPassMarking }
  | { kind: "approval" }
  | { kind: "done" };

/**
 * The next step of a pass, decided here and not by the model: the first phase whose exit the
 * takeoff does not show yet, with what it still lacks. Reading ends with its handoff note
 * (write_handoff only takes it once every page was read), planning with the plan put to the
 * user, the approval with the user, marking with an inventory that has no gaps, checking with
 * finish_check accepted (it is what sets `finishedAt`: nothing else closes the pass).
 *
 * The marking runs one unit at a time (markingUnits.ts): the step names the first unit not done
 * and what that unit still lacks, and carries every unit with how far it is. The units are
 * derived here on every step, like the phase, so they follow an inventory that changes.
 */
export function passStep(project: Project): PassStep {
  const workflow = project.aiWorkflow;
  const inventory = workflow?.inventory ?? [];
  // a plan already asked for (a pass begun in the chat), or sent back, means the reading was done
  const readingClosed = Boolean(
    workflow?.handoffs?.reading || workflow?.checkpoint || workflow?.planRevision,
  );
  if (!workflow || inventory.length === 0 || !readingClosed) {
    const missing: string[] = [];
    if (inventory.length === 0) {
      missing.push(
        "The inventory is empty: record every schedule row and callout with update_inventory.",
      );
    }
    if (!readingClosed) {
      missing.push(
        'The reading is not closed: once every page is read, call write_handoff with phase "reading".',
      );
    }
    return { kind: "phase", phase: "reading", missing };
  }
  if (!planApproved(workflow)) {
    if (workflow.checkpoint?.status === "requested") return { kind: "approval" };
    return {
      kind: "phase",
      phase: "planning",
      missing: [
        ...planBlockers(project),
        workflow.planRevision
          ? "The user sent the plan back with adjustments: apply them, then call request_plan_approval with the plan as it is now."
          : "The plan has not been put to the user: call request_plan_approval.",
      ],
    };
  }
  const gaps = workflowGaps(project);
  const units = markingUnits(project);
  const marking = markingState(units);
  if (gaps.length > 0) {
    // every gap of the inventory is in a unit, so one is open; the whole list is the fallback
    const unit = units.find((u) => !u.done);
    return {
      kind: "phase",
      phase: "marking",
      missing: (unit?.gaps ?? gaps).map((g) => g.message),
      ...(marking ? { marking } : {}),
    };
  }
  if (workflow.finishedAt === undefined) {
    return {
      kind: "phase",
      phase: "checking",
      missing: [
        "The check is not closed: audit what was marked against the drawing, fix what is wrong, and close the pass with finish_check (the report, and a reason for each gap of review_takeoff you leave open).",
      ],
      // every unit is done: reported so whoever follows the pass sees the marking as it ended
      ...(marking ? { marking } : {}),
    };
  }
  return { kind: "done" };
}

/**
 * The user closing the pass: its state leaves the takeoff (the markings stay), so the panel
 * stops showing a pass that is over and later requests meet no gate. The same project when
 * there is none.
 */
export function endPass(project: Project): Project {
  if (!project.aiWorkflow) return project;
  const { aiWorkflow: _ended, ...rest } = project;
  return rest;
}

/** Why a quantity cannot be marked now, for the model; null when it can. */
export function planGateError(project: Project): string | null {
  const workflow = project.aiWorkflow;
  if (!workflow || planApproved(workflow)) return null;
  return workflow.checkpoint
    ? "The plan waits for the user's approval: quantities are refused until then. End your turn and tell the user, in Portuguese, to approve the plan in the app or answer with corrections."
    : "This pass has no approved plan yet, and quantities (add_markings, add_kit_run, add_duct_runs, add_vrf_runs) wait for it. Finish the plan (scale, locations, disciplines, lines, every inventory entry tied to its line or kit), call request_plan_approval and end your turn.";
}

/** The tool with the plan gate in front of it, for the tools in `PLAN_GATED_TOOLS`. */
export function withPlanGate(tool: AgentTool): AgentTool {
  if (!PLAN_GATED_TOOLS.includes(tool.name)) return tool;
  return {
    ...tool,
    async run(args, ctx) {
      const refusal = planGateError(ctx.project());
      if (refusal) throw new ToolError(refusal);
      return tool.run(args, ctx);
    },
  };
}

/** What to do next in each phase, handed to the model with the state. */
export function nextStep(status: WorkflowStatus): string {
  if (status.awaitingApproval) {
    return "The plan waits for the user's approval. Do not mark quantities; if the user asked for changes, fix the plan and call request_plan_approval again.";
  }
  switch (status.phase) {
    case "reading":
      return 'Read every page zoomed in and record each schedule row and callout with update_inventory, with the quantity written or counted. When every page is read, close the reading with write_handoff (phase "reading").';
    case "planning":
      if (status.revisionRequested) {
        return "The user sent the plan back with adjustments (plan_revision in get_workflow): apply what they asked to the scale, locations, disciplines, lines and inventory, keep the rest of the plan as it was, then call request_plan_approval with the plan as it is now and end your turn.";
      }
      return "Check the scale, create the locations, decide the disciplines and create the lines; tie every inventory entry to its line (item_id) or its kit (kit_id), or give it a note, then call request_plan_approval and end your turn.";
    case "marking":
      return "The plan is approved: mark counts and runs, one discipline at a time (marking_units lists the inventory entries each one still has open) and one location at a time within it, until the gaps listed here are gone. In a pass the app runs, the user's message names the one unit of this conversation: mark that one, and leave the gaps of the others to their own conversations.";
    case "checking":
      return status.finished
        ? "The pass is closed: finish_check was accepted. A new request is done directly; a wider scope (a new inventory entry) reopens the pass."
        : "The inventory is covered: audit what was marked against the drawing, call review_takeoff, fix what it lists, and close the pass with finish_check (the report, and a reason for each gap you leave open).";
  }
}
