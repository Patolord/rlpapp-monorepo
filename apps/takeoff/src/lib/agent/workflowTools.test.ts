import { describe, expect, it } from "vitest";
import { kitMode } from "../kits";
import { migrateProject } from "../types";
import { passPhase } from "./pass/phases";
import { phaseKickoff } from "./pass/runner";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";
import {
  approvePlan,
  endPass,
  PLAN_GATED_TOOLS,
  startPass,
  workflowPhase,
  workflowStatus,
} from "./workflow";

/** Call a tool as the protocol does; the result's JSON text parsed. */
async function call(app: FakeApp, name: string, args: Record<string, unknown> = {}) {
  const tool = AGENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const result = await tool.run(args, app.ctx);
  const text = result.content.find((c) => c.type === "text");
  return text && text.type === "text" ? JSON.parse(text.text) : null;
}

const failure = async (app: FakeApp, name: string, args: Record<string, unknown> = {}) => {
  try {
    await call(app, name, args);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  throw new Error(`${name} did not fail`);
};

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
];

/** What a person does in the panel: approve the plan that waits. */
const approve = (app: FakeApp) => app.ctx.commit((p) => approvePlan(p, 1));

/** A pass up to the point where its plan can be put to the user: one grille, asked for twice. */
async function plannedPass(app: FakeApp) {
  const added = await call(app, "update_inventory", {
    entries: [{ source: "Quadro: grelha 400x400 (x2)", quantity: 2 }],
  });
  await call(app, "set_scale", { ratio: 50 });
  await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 200) });
  const item = await call(app, "create_item", {
    name: "Grelha 400x400",
    kind: "count",
    discipline: "Exaustão",
    why_not_catalog: "teste",
  });
  await call(app, "update_inventory", {
    entries: [{ id: added.entries[0].id, item_id: item.item_id }],
  });
  return { entryId: added.entries[0].id as string, itemId: item.item_id as string };
}

describe("a small request, with no pass started", () => {
  it("marks quantities with no plan to approve", async () => {
    const app = fakeApp();
    const item = await call(app, "create_item", {
      name: "Grelha",
      kind: "count",
      discipline: "Exaustão",
      why_not_catalog: "teste",
    });
    await call(app, "add_markings", { item_id: item.item_id, points: [{ x: 10, y: 10 }] });
    expect(app.project().measurements).toHaveLength(1);
    expect(workflowPhase(app.project())).toBeNull();
    expect(await call(app, "get_workflow")).toMatchObject({ started: false });
    expect((await call(app, "get_takeoff")).pass).toBeUndefined();
  });
});

describe("the pass as a workflow", () => {
  it("starts reading when the inventory is first recorded", async () => {
    const app = fakeApp();
    const added = await call(app, "update_inventory", {
      entries: [
        { source: "Quadro: SS-05 (x3)", quantity: 3 },
        { source: "Chamada: grelha 50x30 antecâmara" },
      ],
    });
    expect(added).toMatchObject({ total: 2, phase: "reading" });
    expect(added.entries.map((e: { source: string }) => e.source)).toEqual([
      "Quadro: SS-05 (x3)",
      "Chamada: grelha 50x30 antecâmara",
    ]);
    const state = await call(app, "get_workflow");
    expect(state).toMatchObject({
      started: true,
      phase: "reading",
      awaiting_approval: false,
      quantities_allowed: false,
    });
    expect(state.inventory).toHaveLength(2);
    expect((await call(app, "get_takeoff")).pass).toMatchObject({
      phase: "reading",
      inventory_entries: 2,
    });
  });

  it("refuses every quantity tool until the plan is approved", async () => {
    const app = fakeApp();
    const { itemId } = await plannedPass(app);
    expect(workflowPhase(app.project())).toBe("planning");
    for (const name of PLAN_GATED_TOOLS) {
      expect(await failure(app, name, {})).toContain("request_plan_approval");
    }
    expect(
      await failure(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).toContain("no approved plan");
    expect(app.project().measurements).toHaveLength(0);
  });

  it("puts the plan to the user and waits for the answer", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { itemId } = await plannedPass(app);
    const asked = await call(app, "request_plan_approval", { summary: "Escala 1:50, 1 local." });
    expect(asked).toMatchObject({ status: "awaiting_approval" });
    expect(app.notices.at(-1)).toContain("aprovação");
    expect(workflowStatus(app.project())).toMatchObject({
      phase: "planning",
      awaitingApproval: true,
    });
    expect(
      await failure(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).toContain("waits for the user's approval");

    approve(app);
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved" });
    // the sheet asks for two: marking while one is missing, checking once both are there
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] });
    expect(workflowPhase(app.project())).toBe("marking");
    expect((await call(app, "get_workflow")).gaps[0]).toContain("asks for 2");
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 50, y: 50 }] });
    expect(await call(app, "get_workflow")).toMatchObject({
      phase: "checking",
      quantities_allowed: true,
      gaps: [],
    });
  });

  it("does not take a plan the earlier phases have not prepared", async () => {
    const app = fakeApp();
    expect(await failure(app, "request_plan_approval", { summary: "Plano" })).toContain(
      "inventory is empty",
    );
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    const why = await failure(app, "request_plan_approval", { summary: "Plano" });
    expect(why).toContain("No page has a scale");
    expect(why).toContain("no location");
    expect(why).toContain("no budget line");
    expect(why).toContain("neither the line");
    expect(app.project().aiWorkflow?.checkpoint).toBeUndefined();
  });

  it("takes a note in place of a line for what is not marked", async () => {
    const app = fakeApp({ reviewPlan: true });
    await plannedPass(app);
    await call(app, "update_inventory", {
      entries: [{ source: "Chamada: damper corta-fogo", note: "Fornecido por terceiros" }],
    });
    expect(await call(app, "request_plan_approval", { summary: "Plano" })).toMatchObject({
      status: "awaiting_approval",
    });
  });

  it("approves by itself when no one reviews the run", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const { itemId } = await plannedPass(app);
    expect(await call(app, "request_plan_approval", { summary: "Plano" })).toMatchObject({
      status: "approved",
    });
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved", auto: true });
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] });
    expect(app.project().measurements).toHaveLength(1);
  });

  it("stays in marking while a line the inventory counts on has nothing drawn", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    await call(app, "set_scale", { ratio: 50 });
    await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 200) });
    const tubo = await call(app, "create_item", {
      name: "Tubo de cobre 3/8",
      kind: "linear",
      discipline: "Infra AC",
      why_not_catalog: "teste",
    });
    // a run has no written count to compare: only what is drawn says it was measured
    await call(app, "update_inventory", {
      entries: [{ source: "Quadro: linha frigorígena 3/8", item_id: tubo.item_id }],
    });
    await call(app, "request_plan_approval", { summary: "Plano" });
    const state = await call(app, "get_workflow");
    expect(state.phase).toBe("marking");
    expect(state.gaps[0]).toContain("nothing is marked on it");
    expect((await call(app, "review_takeoff")).gaps.map((g: { kind: string }) => g.kind)).toContain(
      "inventory",
    );

    await call(app, "add_markings", {
      item_id: tubo.item_id,
      paths: [
        [
          { x: 10, y: 10 },
          { x: 110, y: 10 },
        ],
      ],
    });
    expect(await call(app, "get_workflow")).toMatchObject({ phase: "checking", gaps: [] });
  });

  it("hands the marking back split in units once the plan is approved", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { entryId, itemId } = await plannedPass(app);
    const tubo = await call(app, "create_item", {
      name: "Tubo de cobre 3/8",
      kind: "linear",
      discipline: "Infra AC",
      why_not_catalog: "teste",
    });
    const added = await call(app, "update_inventory", {
      entries: [{ source: "Quadro: linha frigorígena 3/8", item_id: tubo.item_id }],
    });
    const pipeEntry = added.entries[0].id;
    await call(app, "request_plan_approval", { summary: "Plano" });
    // while the plan waits the lines can still change: no unit is told yet
    expect(await call(app, "get_workflow")).not.toHaveProperty("marking_units");
    approve(app);
    expect((await call(app, "get_workflow")).marking_units).toEqual([
      { unit: "Exaustão", entries: 1, covered: 0, done: false, open_entries: [entryId] },
      { unit: "Infra AC", entries: 1, covered: 0, done: false, open_entries: [pipeEntry] },
    ]);

    await call(app, "add_markings", {
      item_id: itemId,
      points: [
        { x: 10, y: 10 },
        { x: 50, y: 50 },
      ],
    });
    const state = await call(app, "get_workflow");
    expect(state.phase).toBe("marking");
    expect(state.marking_units).toEqual([
      { unit: "Exaustão", entries: 1, covered: 1, done: true },
      { unit: "Infra AC", entries: 1, covered: 0, done: false, open_entries: [pipeEntry] },
    ]);
    expect(state.next).toContain("marking_units");
  });

  it("takes a note or a typed quantity for a line with nothing drawn", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const { entryId } = await plannedPass(app);
    const tubo = await call(app, "create_item", {
      name: "Prumada de cobre",
      kind: "linear",
      discipline: "Infra AC",
      why_not_catalog: "teste",
    });
    await call(app, "update_inventory", {
      entries: [
        { id: entryId, quantity: 0 },
        { source: "Chamada: prumada até a cobertura", item_id: tubo.item_id },
      ],
    });
    await call(app, "request_plan_approval", { summary: "Plano" });
    expect(workflowPhase(app.project())).toBe("marking");
    const riser = app.project().aiWorkflow?.inventory[1].id;
    await call(app, "update_inventory", {
      entries: [{ id: riser, note: "Vertical: sai da prancha, por estimativa" }],
    });
    expect(workflowPhase(app.project())).toBe("checking");
  });

  it("reopens the plan when the inventory changes under an approval being awaited", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { entryId, itemId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano com 2 grelhas" });
    // the same inventory sent again changes nothing: the request stands
    const same = await call(app, "update_inventory", { entries: [{ id: entryId, quantity: 2 }] });
    expect(same.plan_reopened).toBeUndefined();
    expect(workflowStatus(app.project())).toMatchObject({ awaitingApproval: true });

    const changed = await call(app, "update_inventory", {
      entries: [{ id: entryId, quantity: 20 }],
    });
    expect(changed.plan_reopened).toContain("request_plan_approval");
    expect(app.notices.at(-1)).toContain("nova aprovação");
    expect(app.project().aiWorkflow?.checkpoint).toBeUndefined();
    // the user has nothing stale to approve, and quantities stay refused
    approve(app);
    expect(
      await failure(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).toContain("no approved plan");
  });

  it("reopens an approved plan when its scope changes, not when a count is corrected", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { entryId, itemId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    approve(app);

    const corrected = await call(app, "update_inventory", {
      entries: [{ id: entryId, quantity: 3, note: "uma a mais na planta" }],
    });
    expect(corrected.plan_reopened).toBeUndefined();
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved" });

    const other = await call(app, "create_item", {
      name: "Grelha 600x600",
      kind: "count",
      discipline: "Exaustão",
      why_not_catalog: "teste",
    });
    const retied = await call(app, "update_inventory", {
      entries: [{ id: entryId, item_id: other.item_id }],
    });
    expect(retied.plan_reopened).toBeDefined();
    expect(app.project().aiWorkflow?.checkpoint).toBeUndefined();
    expect(
      await failure(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).toContain("no approved plan");

    await call(app, "request_plan_approval", { summary: "Plano com a grelha maior" });
    approve(app);
    const added = await call(app, "update_inventory", {
      entries: [{ source: "Chamada: veneziana 30x30", note: "a confirmar" }],
    });
    expect(added.plan_reopened).toBeDefined();
    expect(workflowPhase(app.project())).toBe("planning");
  });

  it("plans with kits, whose lines only exist once a run is marked", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const kit = app.ctx.catalog().kits.find((k) => kitMode(k) === "linear");
    if (!kit) throw new Error("no linear factory kit");
    expect(
      await failure(app, "update_inventory", { entries: [{ source: "Quadro", kit_id: "nope" }] }),
    ).toContain("no kit has the id nope");
    await call(app, "update_inventory", {
      entries: [{ source: "Quadro: split 9.000 BTU (x2)", kit_id: kit.id, quantity: 2 }],
    });
    expect(workflowPhase(app.project())).toBe("planning");
    await call(app, "set_scale", { ratio: 50 });
    await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 200) });
    // no budget line yet, and none is needed: the kit creates them when it is marked
    expect(app.project().items).toHaveLength(0);
    expect(await call(app, "request_plan_approval", { summary: "Plano" })).toMatchObject({
      status: "approved",
    });
    const state = await call(app, "get_workflow");
    expect(state.phase).toBe("marking");
    expect(state.inventory[0]).toMatchObject({ kit_id: kit.id, quantity: 2 });
    expect(state.gaps[0]).toContain("no run of it is marked");

    const run = (y: number) => [
      { x: 10, y },
      { x: 110, y },
    ];
    await call(app, "add_kit_run", { kit_id: kit.id, points: run(10) });
    expect((await call(app, "get_workflow")).gaps[0]).toContain("asks for 2");
    await call(app, "add_kit_run", { kit_id: kit.id, points: run(60) });
    expect(await call(app, "get_workflow")).toMatchObject({ phase: "checking", gaps: [] });
  });

  it("ties an entry to a line or to a kit, never both", async () => {
    const app = fakeApp();
    const { entryId, itemId } = await plannedPass(app);
    const kit = app.ctx.catalog().kits.find((k) => kitMode(k) === "linear");
    if (!kit) throw new Error("no linear factory kit");
    expect(
      await failure(app, "update_inventory", {
        entries: [{ id: entryId, item_id: itemId, kit_id: kit.id }],
      }),
    ).toContain("not both");
    // moved to the kit: the line it was tied to is dropped, or the kit would be ignored
    await call(app, "update_inventory", { entries: [{ id: entryId, kit_id: kit.id }] });
    expect(app.project().aiWorkflow?.inventory[0]).toMatchObject({ kitId: kit.id });
    expect(app.project().aiWorkflow?.inventory[0].itemId).toBeUndefined();
    // and back to the line
    await call(app, "update_inventory", { entries: [{ id: entryId, item_id: itemId }] });
    expect(app.project().aiWorkflow?.inventory[0]).toMatchObject({ itemId });
    expect(app.project().aiWorkflow?.inventory[0].kitId).toBeUndefined();
  });

  it("does not take a plan tied to a line that was deleted", async () => {
    const app = fakeApp();
    const { itemId } = await plannedPass(app);
    app.ctx.commit((p) => ({ ...p, items: p.items.filter((i) => i.id !== itemId) }));
    const why = await failure(app, "request_plan_approval", { summary: "Plano" });
    expect(why).toContain("tied to a line that no longer exists");
    expect(why).toContain("Quadro: grelha 400x400 (x2)");
  });

  it("ends when the user closes it, keeping the markings", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const { itemId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] });
    app.ctx.commit(endPass);
    expect(app.project().aiWorkflow).toBeUndefined();
    expect(app.project().measurements).toHaveLength(1);
    expect(workflowPhase(app.project())).toBeNull();
    expect(endPass(app.project())).toBe(app.project());
  });

  it("records which agent asked for the approval", async () => {
    const external = fakeApp();
    await plannedPass(external);
    await call(external, "request_plan_approval", { summary: "Plano" });
    expect(external.project().aiWorkflow?.checkpoint?.requestedBy).toBe("external");

    const builtin = fakeApp({ origin: "builtin" });
    await plannedPass(builtin);
    await call(builtin, "request_plan_approval", { summary: "Plano" });
    expect(builtin.project().aiWorkflow?.checkpoint?.requestedBy).toBe("builtin");
  });

  it("closes the gate again when the plan is asked anew or the pass restarts", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { itemId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    approve(app);
    await call(app, "request_plan_approval", { summary: "Plano com a prancha nova" });
    expect(
      await failure(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] }),
    ).toContain("waits for the user's approval");
    approve(app);
    const restarted = await call(app, "update_inventory", { restart: true });
    expect(restarted).toMatchObject({ total: 0, phase: "reading" });
    // the user's choice to approve the plan stays with the pass started over
    expect(app.project().aiWorkflow).toEqual({ inventory: [], reviewPlan: true });
    expect(await failure(app, "add_markings", {})).toContain("no approved plan");
  });
});

describe("a pass the app approves by itself", () => {
  it("approves the plan as soon as it is ready, and goes on to the marking", async () => {
    const app = fakeApp();
    const { itemId } = await plannedPass(app);
    const asked = await call(app, "request_plan_approval", { summary: "Escala 1:50, 1 local." });
    expect(asked).toMatchObject({ status: "approved" });
    expect(app.notices.at(-1)).toContain("segue para a marcação");
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved", auto: true });
    expect(workflowStatus(app.project())).toMatchObject({ awaitingApproval: false });
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] });
    expect(workflowPhase(app.project())).toBe("marking");
  });

  it("does not send the marking back to the plan when the drawing asks for more", async () => {
    const app = fakeApp();
    await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    const wider = await call(app, "update_inventory", {
      entries: [{ source: "Grelha 300x300 (legenda)", quantity: 4, note: "fora do escopo" }],
    });
    expect(wider.plan_reopened).toBeUndefined();
    expect(app.project().aiWorkflow?.checkpoint).toMatchObject({ status: "approved" });
  });

  it("tells every phase what the user said when starting the pass, and get_workflow too", async () => {
    const app = fakeApp();
    app.ctx.commit((p) => startPass(p, { brief: "  Só exaustão; ignorar a prancha 3.  " }));
    expect(app.project().aiWorkflow).toEqual({
      inventory: [],
      brief: "Só exaustão; ignorar a prancha 3.",
    });
    expect((await call(app, "get_workflow")).user_brief).toBe("Só exaustão; ignorar a prancha 3.");
    expect(phaseKickoff(passPhase("reading"), 1, [], app.project())).toContain(
      '"""\nSó exaustão; ignorar a prancha 3.\n"""',
    );
    // a pass under way keeps how it was started
    expect(startPass(app.project(), { brief: "outra coisa", reviewPlan: true })).toBe(
      app.project(),
    );
  });

  it("names the job's documents to every phase, and offers read_document in each", () => {
    const project = {
      ...fakeApp().project(),
      documents: [
        {
          id: "doc1",
          name: "Memorial.pdf",
          path: "cloud://m",
          kind: "memorial" as const,
          addedAt: 1,
        },
      ],
    };
    for (const phase of ["reading", "planning", "marking", "checking"] as const) {
      expect(phaseKickoff(passPhase(phase), 1, [], project)).toContain(
        'doc1: "Memorial.pdf" (Memorial descritivo)',
      );
      expect(passPhase(phase).tools).toContain("read_document");
    }
    expect(phaseKickoff(passPhase("reading"), 1, [], fakeApp().project())).not.toContain(
      "read_document",
    );
  });

  it("corrects its own lines at once, and proposes changes to a person's", async () => {
    const app = fakeApp({
      project: {
        items: [
          {
            id: "mine",
            name: "Grelha do orçamentista",
            kind: "count",
            color: "#fff",
            group: "Geral",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
            system: "Insuflamento",
          },
        ],
      },
    });
    const own = await call(app, "create_item", {
      name: "Grelha 400x400",
      kind: "count",
      discipline: "Exaustão",
      why_not_catalog: "teste",
    });
    expect(app.project().items.find((i) => i.id === own.item_id)).toMatchObject({
      byAgent: true,
      offCatalogReason: "teste",
    });
    expect(
      await call(app, "update_item", { item_id: own.item_id, name: "Grelha 300x300" }),
    ).toMatchObject({
      status: "applied",
      name: "Grelha 300x300",
    });
    expect(
      await call(app, "update_system", { system: "Exaustão", new_name: "Exaustão WC" }),
    ).toMatchObject({
      status: "applied",
    });
    expect(app.project().items.find((i) => i.id === own.item_id)?.system).toBe("Exaustão WC");
    expect(app.project().aiProposals ?? []).toEqual([]);

    // a line a person made still goes to the review
    expect(await call(app, "update_item", { item_id: "mine", name: "Outra" })).toMatchObject({
      status: "pending_approval",
    });
    expect(app.project().items.find((i) => i.id === "mine")?.name).toBe("Grelha do orçamentista");
  });
});

describe("the inventory", () => {
  it("changes, clears and removes entries by id", async () => {
    const app = fakeApp();
    const { entryId, itemId } = await plannedPass(app);
    await call(app, "update_inventory", {
      entries: [{ id: entryId, quantity: 3, note: "conferir com o cliente" }],
    });
    expect(app.project().aiWorkflow?.inventory[0]).toEqual({
      id: entryId,
      source: "Quadro: grelha 400x400 (x2)",
      itemId,
      quantity: 3,
      note: "conferir com o cliente",
    });
    await call(app, "update_inventory", {
      entries: [{ id: entryId, item_id: null, quantity: null, note: null }],
    });
    expect(app.project().aiWorkflow?.inventory[0]).toEqual({
      id: entryId,
      source: "Quadro: grelha 400x400 (x2)",
    });
    expect(await call(app, "update_inventory", { remove: [entryId] })).toMatchObject({ total: 0 });
  });

  it("refuses what it cannot place", async () => {
    const app = fakeApp();
    expect(await failure(app, "update_inventory", {})).toContain("Nothing to do");
    expect(await failure(app, "update_inventory", { entries: [{ quantity: 2 }] })).toContain(
      'needs "source"',
    );
    expect(
      await failure(app, "update_inventory", { entries: [{ source: "Quadro", item_id: "nope" }] }),
    ).toContain("no line has the id nope");
    expect(
      await failure(app, "update_inventory", { entries: [{ id: "nope", note: "x" }] }),
    ).toContain("no inventory entry has the id nope");
    expect(await failure(app, "update_inventory", { remove: ["nope"] })).toContain("nope");
    expect(app.project().aiWorkflow).toBeUndefined();
  });

  it("is what review_takeoff checks when no inventory is passed", async () => {
    const app = fakeApp({ autoApprovePlan: true });
    const before = await call(app, "review_takeoff");
    expect(before.gaps.map((g: { kind: string }) => g.kind)).toContain("no_inventory");

    const { itemId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 10, y: 10 }] });
    const review = await call(app, "review_takeoff");
    const kinds = review.gaps.map((g: { kind: string }) => g.kind);
    expect(kinds).not.toContain("no_inventory");
    const inventory = review.gaps.find((g: { kind: string }) => g.kind === "inventory");
    expect(inventory.message).toContain("asks for 2");
  });

  it("is saved with the takeoff", async () => {
    const app = fakeApp({ reviewPlan: true });
    await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    const reopened = migrateProject(JSON.parse(JSON.stringify(app.project())));
    expect(reopened.aiWorkflow).toEqual(app.project().aiWorkflow);
    expect(workflowStatus(reopened)).toMatchObject({ phase: "planning", awaitingApproval: true });
  });
});

/** The page of the fake drawing read in two pictures sharp enough, as a model reading it does. */
async function readPage(app: FakeApp, page = 1) {
  await call(app, "view_page", { page, region: { x: 0, y: 0, w: 500, h: 800 }, max_px: 1400 });
  await call(app, "view_page", { page, region: { x: 500, y: 0, w: 500, h: 800 }, max_px: 1400 });
}

/** The takeoff as a reloaded page or a reopened file gets it, in an app that saw nothing yet. */
const reloaded = (app: FakeApp, init: Parameters<typeof fakeApp>[0] = {}) =>
  fakeApp({ ...init, project: migrateProject(JSON.parse(JSON.stringify(app.project()))) });

describe("what the agent read, kept with the takeoff", () => {
  const note = { phase: "reading", text: "Carimbo: escala 1:50." };

  it("closes the reading after a reload when every page was read before it", async () => {
    const app = fakeApp();
    await readPage(app);
    // the pictures ride on the inventory's undo step: looking at the sheet makes none
    expect(app.commits).toBe(0);
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    expect(app.commits).toBe(1);
    expect(app.project().aiWorkflow?.viewed?.d1.pages[0]).toMatchObject({ cols: 7, rows: 6 });

    const next = reloaded(app);
    expect(await call(next, "write_handoff", note)).toMatchObject({ saved: "reading" });
    expect(workflowPhase(next.project())).toBe("planning");
  });

  it("still asks, after a reload, for what was not read before it", async () => {
    const app = fakeApp();
    await call(app, "view_page", { region: { x: 0, y: 0, w: 500, h: 800 }, max_px: 1400 });
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    // seen after the last pass tool and never saved: a reload loses it
    await call(app, "view_page", { region: { x: 500, y: 0, w: 500, h: 800 }, max_px: 1400 });

    const next = reloaded(app);
    const unread = await failure(next, "write_handoff", note);
    expect(unread).toContain("The reading is not finished");
    expect(unread).toContain('"x":450');
    expect(unread).not.toContain('"x":0,');
    // and get_workflow says what is left, so the conversation that resumes reads only that
    const left = (await call(next, "get_workflow")).unread;
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ drawing_id: "d1", page: 1 });
    expect(left[0].message).toContain("43% seen");
    expect(left[0].regions[0]).toEqual({ x: 450, y: 0, w: 550, h: 150 });
    expect("kind" in left[0]).toBe(false);
    await call(next, "view_page", { region: { x: 500, y: 0, w: 500, h: 800 }, max_px: 1400 });
    expect((await call(next, "get_workflow")).unread).toEqual([]);
    expect(await call(next, "write_handoff", note)).toMatchObject({ saved: "reading" });
    // once the reading is closed there is nothing to list
    expect("unread" in (await call(next, "get_workflow"))).toBe(false);
    // the handoff saved what it had just checked
    const again = reloaded(next);
    expect(again.ctx.seen.coverage("d1", 0, { w: 1000, h: 800 }).seen).toBe(1);
  });

  it("tells review_takeoff after a reload which pages were read", async () => {
    const app = fakeApp();
    await readPage(app);
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01", note: "outros" }] });
    const kinds = async (of: FakeApp) =>
      (await call(of, "review_takeoff")).gaps.map((g: { kind: string }) => g.kind);
    expect(await kinds(reloaded(app))).not.toContain("unviewed_area");
    // the same takeoff with the pass closed: its reading left with it
    const closed = reloaded(app);
    closed.ctx.commit(endPass);
    expect(await kinds(closed)).toContain("unviewed_area");
  });

  it("starts the reading over when the pass restarts", async () => {
    const app = fakeApp();
    await readPage(app);
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    await call(app, "update_inventory", { restart: true });
    expect(app.project().aiWorkflow).toEqual({ inventory: [] });
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    expect(await failure(app, "write_handoff", note)).toContain("The reading is not finished");
  });

  it("does not take the reading of a page whose size changed since", async () => {
    const app = fakeApp();
    await readPage(app);
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    // the same PDF path now holds a sheet of another size
    const next = reloaded(app, { doc: { sizes: [{ w: 1400, h: 800 }] } });
    expect(await failure(next, "write_handoff", note)).toContain("0% seen");
  });

  it("opens a takeoff saved before the reading was kept as it was", async () => {
    const app = fakeApp();
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    const old = JSON.parse(JSON.stringify(app.project()));
    expect("viewed" in old.aiWorkflow).toBe(false);
    const next = fakeApp({ project: migrateProject(old) });
    expect(next.project().aiWorkflow).toEqual(old.aiWorkflow);
    // nothing was kept, so the sheet is to be read: the miss is on the safe side
    expect(await failure(next, "write_handoff", note)).toContain("0% seen");
  });
});

describe("where an inventory entry was read", () => {
  const twoPages = {
    sizes: [
      { w: 1000, h: 800 },
      { w: 1000, h: 800 },
    ],
  };

  it("is recorded with the entry and handed back by get_workflow", async () => {
    const app = fakeApp({ doc: twoPages });
    await call(app, "update_inventory", {
      entries: [
        {
          source: "Quadro: grelha 400x400 (x2)",
          quantity: 2,
          origin: { drawing: "d1", page: 2, region: { x: 700.04, y: 40, w: 250, h: 120 } },
        },
        // the drawing shown in the app when none is named, and the page alone
        { source: "Chamada: veneziana 600x600", origin: { page: 1 } },
        { source: "Nota geral" },
      ],
    });
    const [grille, louver, general] = app.project().aiWorkflow?.inventory ?? [];
    expect(grille.origin).toEqual({
      drawingId: "d1",
      page: 1,
      region: { x: 700, y: 40, w: 250, h: 120 },
    });
    expect(louver.origin).toEqual({ drawingId: "d1", page: 0 });
    expect("origin" in general).toBe(false);

    const workflow = await call(app, "get_workflow");
    expect(workflow.inventory.map((e: { origin?: unknown }) => e.origin)).toEqual([
      { drawing: "d1", page: 2, region: { x: 700, y: 40, w: 250, h: 120 } },
      { drawing: "d1", page: 1 },
      undefined,
    ]);
    // and it is saved with the takeoff
    expect(reloaded(app).project().aiWorkflow?.inventory).toEqual(
      app.project().aiWorkflow?.inventory,
    );
  });

  it("is kept when the entry changes, replaced when sent again and cleared with null", async () => {
    const app = fakeApp({ doc: twoPages });
    const added = await call(app, "update_inventory", {
      entries: [{ source: "Quadro: VE-01", origin: { page: 2 } }],
    });
    const id = added.entries[0].id;
    await call(app, "update_inventory", { entries: [{ id, quantity: 3 }] });
    expect(app.project().aiWorkflow?.inventory[0].origin).toEqual({ drawingId: "d1", page: 1 });
    await call(app, "update_inventory", {
      entries: [{ id, origin: { page: 1, region: { x: 10, y: 10, w: 50, h: 20 } } }],
    });
    expect(app.project().aiWorkflow?.inventory[0].origin).toEqual({
      drawingId: "d1",
      page: 0,
      region: { x: 10, y: 10, w: 50, h: 20 },
    });
    await call(app, "update_inventory", { entries: [{ id, origin: null }] });
    expect(app.project().aiWorkflow?.inventory[0]).toEqual({
      id,
      source: "Quadro: VE-01",
      quantity: 3,
    });
  });

  it("refuses a place the takeoff's drawings do not have", async () => {
    const app = fakeApp({ doc: twoPages });
    const at = (origin: unknown) =>
      failure(app, "update_inventory", { entries: [{ source: "Quadro: VE-01", origin }] });
    expect(await at({ drawing: "nope", page: 1 })).toContain("no drawing has the id nope");
    expect(await at({ page: 3 })).toContain("planta.pdf has 2 pages, not a page 3");
    expect(await at({ page: 0 })).toContain("page must be a page number, starting at 1");
    expect(await at({})).toContain("entries[0].origin.page");
    expect(await at("página 2")).toContain('must be {"drawing", "page", "region"}');
    expect(await at({ page: 1, region: { x: 0, y: 0, w: 0, h: 10 } })).toContain(
      "entries[0].origin.region must be",
    );
    expect(await at({ page: 1, region: { x: 5000, y: 0, w: 10, h: 10 } })).toContain(
      "outside the page, which is 1000 × 800 points",
    );
    // nothing of a refused call is kept
    expect(app.project().aiWorkflow).toBeUndefined();
    // a region partly off the page is cut to it
    await call(app, "update_inventory", {
      entries: [
        { source: "Rodapé", origin: { page: 1, region: { x: 900, y: 700, w: 400, h: 400 } } },
      ],
    });
    expect(app.project().aiWorkflow?.inventory[0].origin?.region).toEqual({
      x: 900,
      y: 700,
      w: 100,
      h: 100,
    });
  });

  it("does not reopen a plan that waits for the answer: it is not what the user approves", async () => {
    const app = fakeApp({ reviewPlan: true });
    const { entryId } = await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    const placed = await call(app, "update_inventory", {
      entries: [{ id: entryId, origin: { page: 1, region: { x: 10, y: 10, w: 50, h: 20 } } }],
    });
    expect(placed.plan_reopened).toBeUndefined();
    expect(app.project().aiWorkflow?.checkpoint?.status).toBe("requested");
    expect(app.project().aiWorkflow?.inventory[0].origin?.page).toBe(0);
  });

  it("is not handed back once its drawing left the takeoff", async () => {
    const app = fakeApp();
    await call(app, "update_inventory", {
      entries: [{ source: "Quadro: VE-01", origin: { page: 1 } }],
    });
    app.ctx.commit((p) => ({ ...p, drawings: [], activeDrawingId: null }));
    expect((await call(app, "get_workflow")).inventory[0].origin).toBeUndefined();
  });
});
