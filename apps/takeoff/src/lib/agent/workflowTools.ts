/**
 * The tools of the pass as a workflow (see workflow.ts): the state the agent reads when it
 * starts or resumes, the inventory it writes down as it reads the sheets, the checkpoint where
 * a person approves the plan before any quantity is marked, and the closing of the check
 * (finishCheck.ts).
 */
import type { AiHandoffPhase, Project } from "../types";
import { DRAWING_SCHEMA, oneOf, optBool, PAGE_SCHEMA, str } from "./args";
import { finishCheck } from "./finishCheck";
import { type PageSeen, unviewedGaps } from "./scope";
import { type AgentTool, json, ToolError } from "./toolTypes";
import {
  type InventoryChange,
  nextStep,
  planGateError,
  requestPlanApproval,
  saveHandoff,
  updateInventory,
  workflowGaps,
  workflowStatus,
} from "./workflow";

const getWorkflow: AgentTool = {
  name: "get_workflow",
  title: "Andamento da passada",
  description:
    "Where the pass over this takeoff stands, as the app tracks it: the phase (reading, planning, marking, checking), whether the plan waits for the user's approval, the inventory saved so far (each schedule row and callout, with the line that quantifies it), what the inventory still lacks on the takeoff, and what to do next. Call it when you start, and again after a long stretch of work or a new chat: it is saved with the takeoff, so trust it over your memory of the conversation. started: false means no pass is under way (a small request needs none).",
  inputSchema: { type: "object", properties: {} },
  readOnly: true,
  async run(_args, ctx) {
    const project = ctx.project();
    const status = workflowStatus(project);
    if (!status) {
      return json({
        started: false,
        next: "No pass is under way. For a full takeoff of a drawing, start one by recording the inventory with update_inventory; for a small request, work directly.",
      });
    }
    const checkpoint = project.aiWorkflow?.checkpoint;
    return json({
      started: true,
      phase: status.phase,
      awaiting_approval: status.awaitingApproval,
      quantities_allowed: planGateError(project) === null,
      ...(checkpoint ? { plan: { status: checkpoint.status, summary: checkpoint.summary } } : {}),
      inventory: (project.aiWorkflow?.inventory ?? []).map((e) => ({
        id: e.id,
        source: e.source,
        ...(e.itemId ? { item_id: e.itemId } : {}),
        ...(e.kitId ? { kit_id: e.kitId } : {}),
        ...(e.quantity !== undefined ? { quantity: e.quantity } : {}),
        ...(e.note ? { note: e.note } : {}),
      })),
      gaps: workflowGaps(project).map((g) => g.message),
      ...(project.aiWorkflow?.handoffs ? { handoffs: project.aiWorkflow.handoffs } : {}),
      ...(status.finished ? { finished: true } : {}),
      // how the check closed the pass (finish_check): the report and the gaps left with a reason
      ...(status.finished && project.aiWorkflow?.closing
        ? { closing: project.aiWorkflow.closing }
        : {}),
      next: nextStep(status),
    });
  },
};

/** One entry of update_inventory, checked; a field sent as null or "" clears it. */
function inventoryChange(raw: unknown, i: number): InventoryChange {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ToolError(`entries[${i}] must be an object.`);
  }
  const e = raw as Record<string, unknown>;
  const change: InventoryChange = {};
  const text = (key: string): string | null | undefined => {
    const v = e[key];
    if (v === undefined) return undefined;
    if (v === null || v === "") return null;
    if (typeof v !== "string") throw new ToolError(`entries[${i}].${key} must be a string.`);
    return v.trim() || null;
  };
  const id = text("id");
  if (id) change.id = id;
  const source = text("source");
  if (source) change.source = source;
  const itemId = text("item_id");
  if (itemId !== undefined) change.itemId = itemId;
  const kitId = text("kit_id");
  if (kitId !== undefined) change.kitId = kitId;
  const note = text("note");
  if (note !== undefined) change.note = note;
  if (e.quantity !== undefined) {
    if (e.quantity === null) change.quantity = null;
    else if (typeof e.quantity === "number" && Number.isFinite(e.quantity) && e.quantity >= 0) {
      change.quantity = e.quantity;
    } else {
      throw new ToolError(`entries[${i}].quantity must be a number ≥ 0.`);
    }
  }
  return change;
}

const updateInventoryTool: AgentTool = {
  name: "update_inventory",
  title: "Anotar o inventário",
  description:
    "Write down what the sheets ask for, as you read them: one entry per schedule row and per callout (a note with a leader naming a grille, louver, fan, detector...), including the ones at the foot or side of the sheet, each with the quantity written or counted. The first call starts the pass. Later, tie each entry to what will quantify it, the budget line (item_id from create_item) or the kit (kit_id from list_kits, whose lines only exist once its run is marked), or give it a note saying why it is not marked (another sheet, by others, a doubt for the user): the plan can only be approved once every entry has one or the other. An entry sent with id changes that entry (null clears a field); without id it is added. The inventory is saved with the takeoff and is what review_takeoff checks, so it survives a long conversation: what stays only in your head does not. The plan the user approves is this inventory: changing it while the approval is awaited, or adding an entry or tying one to another line or kit after it was given, reopens the plan (ask again with request_plan_approval); correcting a quantity or a note while marking does not. restart: true begins a new pass (empties the inventory; the plan needs approval again).",
  inputSchema: {
    type: "object",
    properties: {
      entries: {
        type: "array",
        description: "Entries to add (no id) or change (with id).",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "Entry to change, from an earlier call." },
            source: {
              type: "string",
              description:
                'Where you read it and what it says: "Quadro: SS-05 (x3)", "Chamada: grelha 50x30 insuflamento antecâmara". Required for a new entry.',
            },
            item_id: {
              type: ["string", "null"],
              description: "The line that quantifies it.",
            },
            kit_id: {
              type: ["string", "null"],
              description:
                "The kit that quantifies it (id from list_kits), in place of a line: for a kit, quantity is the number of its runs (one per piece for a count kit).",
            },
            quantity: {
              type: ["number", "null"],
              description: "Pieces written on the sheet or counted on the plan (count lines).",
            },
            note: {
              type: ["string", "null"],
              description: "Why it is not marked: another sheet, by others, a doubt for the user.",
            },
          },
        },
      },
      remove: {
        type: "array",
        description: "Ids of entries recorded by mistake.",
        items: { type: "string" },
      },
      restart: {
        type: "boolean",
        description: "Begin a new pass: empty the inventory and require a new plan approval.",
      },
    },
  },
  readOnly: false,
  async run(args, ctx) {
    const rawEntries = args.entries ?? [];
    if (!Array.isArray(rawEntries)) throw new ToolError('"entries" must be a list.');
    const rawRemove = args.remove ?? [];
    if (!Array.isArray(rawRemove) || rawRemove.some((id) => typeof id !== "string" || !id)) {
      throw new ToolError('"remove" must be a list of entry ids.');
    }
    const restart = optBool(args, "restart") ?? false;
    if (rawEntries.length === 0 && rawRemove.length === 0 && !restart) {
      throw new ToolError('Nothing to do: pass "entries", "remove" or "restart".');
    }
    const changes = rawEntries.map(inventoryChange);
    const kits = new Set(ctx.catalog().kits.map((k) => k.id));
    for (const [i, change] of changes.entries()) {
      if (change.kitId && !kits.has(change.kitId)) {
        throw new ToolError(`entries[${i}]: no kit has the id ${change.kitId}. Call list_kits.`);
      }
    }
    // checked against the takeoff as it is when committed, not as it was when the call started
    let touched: { id: string; source: string }[] = [];
    let reopened = false;
    ctx.commit((p) => {
      const next = updateInventory(p, changes, { remove: rawRemove as string[], restart });
      touched = next.touched.map((e) => ({ id: e.id, source: e.source }));
      reopened = next.reopened;
      return next.project;
    });
    const project = ctx.project();
    const status = workflowStatus(project);
    if (reopened) ctx.notify("IA: o plano mudou e vai precisar de nova aprovação");
    return json({
      entries: touched,
      total: project.aiWorkflow?.inventory.length ?? 0,
      ...(reopened
        ? {
            plan_reopened:
              "The inventory is no longer the plan the user saw, so its approval no longer stands: call request_plan_approval again with the plan as it is now. Quantities are refused until it is approved.",
          }
        : {}),
      ...(status ? { phase: status.phase, next: nextStep(status) } : {}),
    });
  },
};

const requestPlanApprovalTool: AgentTool = {
  name: "request_plan_approval",
  title: "Pedir aprovação do plano",
  description:
    "Put the plan of the pass to the user, before marking any quantity: a wrong scale, scope or split of disciplines is cheap to fix now and costs the whole pass later. Call it once the inventory is recorded, the scale is set and checked, the locations and budget lines exist and every inventory entry is tied to its line or has a note. summary is what the user reads, in Portuguese: each page's scale and how you checked it, the disciplines, the locations, the lines (kits and off-catalog ones named) and your doubts. Then end your turn: counts and runs are refused until the user approves in the app. When the user answers with corrections, fix the plan and call this again.",
  inputSchema: {
    type: "object",
    properties: {
      summary: {
        type: "string",
        description: "The plan in Portuguese, short enough to read in a minute.",
      },
    },
    required: ["summary"],
  },
  readOnly: false,
  async run(args, ctx) {
    const summary = str(args, "summary");
    const auto = ctx.autoApprovePlan();
    ctx.commit((p) =>
      requestPlanApproval(p, summary, Date.now(), { auto, requestedBy: ctx.origin }),
    );
    if (auto) {
      return json({
        status: "approved",
        note: "No one reviews this run, so the plan was approved by the app. Go on to the quantities.",
      });
    }
    ctx.notify("IA: plano pronto, aguardando a sua aprovação no painel do agente");
    return json({
      status: "awaiting_approval",
      note: "End your turn now with a short message in Portuguese: the plan in a few lines and what you need confirmed. The user approves in the app or answers with corrections; quantities are refused until then.",
    });
  },
};

const HANDOFF_PHASES: readonly AiHandoffPhase[] = ["reading", "planning", "marking"];

/** The pages a reading leaves out on purpose, by "drawingId#page0", with the reason given. */
function pagesOutOfScope(args: Record<string, unknown>, project: Project): Map<string, string> {
  const out = new Map<string, string>();
  if (args.out_of_scope === undefined || args.out_of_scope === null) return out;
  if (!Array.isArray(args.out_of_scope)) throw new ToolError('"out_of_scope" must be a list.');
  for (const [i, raw] of args.out_of_scope.entries()) {
    const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const drawingId =
      typeof e.drawing === "string" && e.drawing ? e.drawing : project.activeDrawingId;
    const drawing = project.drawings.find((d) => d.id === drawingId);
    if (!drawing) throw new ToolError(`out_of_scope[${i}]: no drawing with that id.`);
    if (typeof e.page !== "number" || !Number.isInteger(e.page) || e.page < 1) {
      throw new ToolError(`out_of_scope[${i}].page must be a page number, starting at 1.`);
    }
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!reason)
      throw new ToolError(`out_of_scope[${i}] needs "reason": why the page is left out.`);
    out.set(`${drawing.id}#${e.page - 1}`, `${drawing.name}, página ${e.page}: ${reason}`);
  }
  return out;
}

const writeHandoff: AgentTool = {
  name: "write_handoff",
  title: "Nota para a próxima fase",
  description:
    'Leave for the next phase of the pass what it needs and cannot read off the takeoff. When the app drives the pass, each phase is its own conversation: only the takeoff, the saved inventory and these notes cross from one to the next, so what is not written here is lost. phase "reading" closes the reading and is only taken once the inventory is recorded and every page of every drawing was seen at a readable zoom (the regions still to read come back otherwise); its note says what the title block claims as scale, what the symbols and tags of the legend stand for, where each system is on the sheets and your doubts. A page that is not part of this takeoff (a cover sheet, another discipline) goes in out_of_scope with the reason, instead of being read. "planning" and "marking" are free notes: decisions taken and why, what is left. Write the note in Portuguese: the user can read it.',
  inputSchema: {
    type: "object",
    properties: {
      phase: { type: "string", enum: HANDOFF_PHASES, description: "The phase you are closing." },
      text: { type: "string", description: "The note, in Portuguese." },
      out_of_scope: {
        type: "array",
        description: 'Only with phase "reading": pages left out of the takeoff on purpose.',
        items: {
          type: "object",
          properties: {
            drawing: DRAWING_SCHEMA,
            page: PAGE_SCHEMA,
            reason: { type: "string", description: "Why the page is not part of this takeoff." },
          },
          required: ["page", "reason"],
        },
      },
    },
    required: ["phase", "text"],
  },
  readOnly: false,
  async run(args, ctx) {
    const phase = oneOf(args, "phase", HANDOFF_PHASES);
    let note = str(args, "text");
    if (phase === "reading") {
      const project = ctx.project();
      if ((project.aiWorkflow?.inventory.length ?? 0) === 0) {
        throw new ToolError(
          "The inventory is empty: record every schedule row and callout with update_inventory before closing the reading.",
        );
      }
      const skipped = pagesOutOfScope(args, project);
      const pages: PageSeen[] = [];
      for (const drawing of project.drawings) {
        const doc = await ctx.doc(drawing);
        doc.sizes.forEach((size, page) => {
          if (skipped.has(`${drawing.id}#${page}`)) return;
          pages.push({
            drawingId: drawing.id,
            drawingName: drawing.name,
            page,
            coverage: ctx.seen.coverage(drawing.id, page, size),
          });
        });
      }
      const unread = unviewedGaps(pages);
      if (unread.length > 0) {
        const list = unread.map((g) => `${g.message} Regions: ${JSON.stringify(g.regions)}`);
        throw new ToolError(
          `The reading is not finished:\n- ${list.join("\n- ")}\nRead those regions, or pass out_of_scope for a page that is not part of this takeoff, then call write_handoff again.`,
        );
      }
      if (skipped.size > 0) {
        note += `\n\nPáginas fora do escopo:\n- ${[...skipped.values()].join("\n- ")}`;
      }
    }
    ctx.commit((p) => saveHandoff(p, phase, note));
    const status = workflowStatus(ctx.project());
    return json({
      saved: phase,
      ...(status ? { phase: status.phase, next: nextStep(status) } : {}),
    });
  },
};

export const WORKFLOW_TOOLS: AgentTool[] = [
  getWorkflow,
  updateInventoryTool,
  writeHandoff,
  requestPlanApprovalTool,
  finishCheck,
];
