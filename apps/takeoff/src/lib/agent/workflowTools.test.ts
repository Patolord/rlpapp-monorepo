import { describe, expect, it } from "vitest";
import { kitMode } from "../kits";
import { migrateProject } from "../types";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";
import { approvePlan, endPass, PLAN_GATED_TOOLS, workflowPhase, workflowStatus } from "./workflow";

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
    const app = fakeApp();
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
    const app = fakeApp();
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
    const app = fakeApp();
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
    const app = fakeApp();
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
    const app = fakeApp();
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
    expect(app.project().aiWorkflow).toEqual({ inventory: [] });
    expect(await failure(app, "add_markings", {})).toContain("no approved plan");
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
    const app = fakeApp();
    await plannedPass(app);
    await call(app, "request_plan_approval", { summary: "Plano" });
    const reopened = migrateProject(JSON.parse(JSON.stringify(app.project())));
    expect(reopened.aiWorkflow).toEqual(app.project().aiWorkflow);
    expect(workflowStatus(reopened)).toMatchObject({ phase: "planning", awaitingApproval: true });
  });
});
