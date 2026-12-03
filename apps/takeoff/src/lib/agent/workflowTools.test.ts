import { describe, expect, it } from "vitest";
import { migrateProject } from "../types";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";
import { approvePlan, PLAN_GATED_TOOLS, workflowPhase, workflowStatus } from "./workflow";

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
