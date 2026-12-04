import { describe, expect, it } from "vitest";
import { migrateProject } from "../types";
import { justifiedGapRows } from "./closing";
import { gapKey } from "./coverage";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";
import { approvePlan, passStep, workflowStatus } from "./workflow";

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

/** The whole page in a picture sharp enough to read, as view_page records it. */
const readThePage = (app: FakeApp) =>
  app.ctx.seen.record("d1", 0, { x: 0, y: 0, w: 1000, h: 800 }, 2);

interface Gap {
  key: string;
  kind: string;
}

const gapsNow = async (app: FakeApp): Promise<Gap[]> => (await call(app, "review_takeoff")).gaps;

/**
 * A pass whose marking is done: the plan approved and the two pieces the sheet asks for marked
 * at `points`, inside the one room unless a point is put outside it.
 */
async function markedPass(
  app: FakeApp,
  line: string,
  points: { x: number; y: number }[] = [
    { x: 10, y: 10 },
    { x: 50, y: 50 },
  ],
) {
  const added = await call(app, "update_inventory", {
    entries: [{ source: `Quadro: ${line} (x2)`, quantity: 2 }],
  });
  await call(app, "set_scale", { ratio: 50 });
  await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 200) });
  const item = await call(app, "create_item", {
    name: line,
    kind: "count",
    discipline: "Infra AC",
    why_not_catalog: "teste",
  });
  await call(app, "update_inventory", {
    entries: [{ id: added.entries[0].id, item_id: item.item_id }],
  });
  await call(app, "request_plan_approval", { summary: "Escala 1:50, 1 local, 1 linha." });
  app.ctx.commit((p) => approvePlan(p, 1));
  await call(app, "add_markings", { item_id: item.item_id, points });
  return { entryId: added.entries[0].id as string, itemId: item.item_id as string };
}

/** Two evaporators with no line set drawn, one of them outside the room: three open gaps. */
const EVAPORATOR = "Evaporadora hi-wall 12.000";
const evaporators = (app: FakeApp) =>
  markedPass(app, EVAPORATOR, [
    { x: 10, y: 10 },
    { x: 500, y: 500 },
  ]);

const REASON = "A prancha não mostra a linha frigorígena: sobe para o pavimento superior.";

describe("finish_check", () => {
  it("closes the pass when the review lists nothing", async () => {
    const app = fakeApp();
    await markedPass(app, "Grelha 400x400");
    readThePage(app);
    expect(passStep(app.project())).toMatchObject({ kind: "phase", phase: "checking" });
    expect(passStep(app.project())).toMatchObject({
      missing: [expect.stringContaining("finish_check")],
    });

    const closed = await call(app, "finish_check", { report: "  Duas grelhas na Sala.  " });
    expect(closed).toMatchObject({
      finished: true,
      report: "Duas grelhas na Sala.",
      justified: [],
      pending_suggestions: 3,
    });
    const workflow = app.project().aiWorkflow;
    expect(workflow?.finishedAt).toEqual(expect.any(Number));
    expect(new Date(workflow?.finishedAt ?? 0).toISOString()).toBe(closed.finished_at);
    expect(workflow?.closing).toEqual({ report: "Duas grelhas na Sala.", justified: [] });
    expect(passStep(app.project())).toEqual({ kind: "done" });
    expect(workflowStatus(app.project())).toMatchObject({ phase: "checking", finished: true });
    expect(app.notices.at(-1)).toBe("IA: conferência fechada");
    // an agent that resumes reads how the pass was closed
    expect(await call(app, "get_workflow")).toMatchObject({
      finished: true,
      closing: { report: "Duas grelhas na Sala.", justified: [] },
      next: expect.stringContaining("The pass is closed"),
    });
  });

  it("refuses while a gap is neither fixed nor justified, listing each with its key", async () => {
    const app = fakeApp();
    await evaporators(app);
    readThePage(app);
    const gaps = await gapsNow(app);
    expect(gaps.map((g) => g.kind).sort()).toEqual([
      "equipment_without_run",
      "equipment_without_run",
      "outside_locations",
    ]);
    // each gap has a key of its own, and a second review gives the same ones
    expect(new Set(gaps.map((g) => g.key)).size).toBe(3);
    expect((await gapsNow(app)).map((g) => g.key)).toEqual(gaps.map((g) => g.key));

    const refused = await failure(app, "finish_check", { report: "Relatório." });
    expect(refused).toContain("The check cannot be closed yet");
    expect(refused).toContain("Still open (3)");
    for (const gap of gaps) expect(refused).toContain(`[${gap.key}] fix it or justify it`);
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
    expect(app.project().aiWorkflow?.closing).toBeUndefined();

    // one reason does not cover the others
    const partly = await failure(app, "finish_check", {
      report: "Relatório.",
      justifications: [{ gap: gaps[0].key, reason: REASON }],
    });
    expect(partly).toContain("Still open (2)");
    expect(partly).not.toContain(`[${gaps[0].key}]`);
    expect(passStep(app.project())).toMatchObject({ kind: "phase", phase: "checking" });
  });

  it("takes a reason for each gap left open and keeps it with the takeoff", async () => {
    const app = fakeApp();
    await evaporators(app);
    readThePage(app);
    const gaps = await gapsNow(app);
    const outside = gaps.find((g) => g.kind === "outside_locations");
    if (!outside) throw new Error("no outside_locations gap");
    const closed = await call(app, "finish_check", {
      report: "Duas evaporadoras; linhas frigorígenas fora desta folha.",
      justifications: gaps.map((g) => ({
        gap: g.key,
        reason: g === outside ? "A unidade externa fica na laje técnica, sem ambiente." : REASON,
      })),
    });
    expect(closed.finished).toBe(true);
    expect(closed.justified).toEqual(app.project().aiWorkflow?.closing?.justified);
    expect(app.project().aiWorkflow?.closing?.justified).toEqual(
      expect.arrayContaining([
        {
          gap: outside.key,
          kind: "outside_locations",
          reason: "A unidade externa fica na laje técnica, sem ambiente.",
        },
        expect.objectContaining({
          kind: "equipment_without_run",
          item: EVAPORATOR,
          page: 1,
          reason: REASON,
        }),
      ]),
    );
    expect(closed.justified).toHaveLength(3);
    expect(passStep(app.project())).toEqual({ kind: "done" });
    expect(app.notices.at(-1)).toBe("IA: conferência fechada, com 3 pendências justificadas");
  });

  it("refuses a justification of a gap the review does not list", async () => {
    const app = fakeApp();
    await evaporators(app);
    readThePage(app);
    const justifications = (await gapsNow(app)).map((g) => ({ gap: g.key, reason: REASON }));
    const madeUp = await failure(app, "finish_check", {
      report: "Relatório.",
      justifications: [...justifications, { gap: gapKey("off_catalog", "nope"), reason: REASON }],
    });
    expect(madeUp).toContain("Justifications refused");
    expect(madeUp).toContain("justifications[3]: the review lists no gap with the key");
    expect(madeUp).not.toContain("Still open");
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();

    // nor of one that was fixed since: the room now holds both units
    await call(app, "create_location", { name: "Laje técnica", polygon: square(400, 400, 200) });
    const stale = await failure(app, "finish_check", { report: "Relatório.", justifications });
    expect(stale).toContain("the review lists no gap with the key");
    expect(stale).toContain("drop the justification of a gap you fixed");

    expect(
      await failure(app, "finish_check", {
        report: "Relatório.",
        justifications: [justifications[0], justifications[0]],
      }),
    ).toContain("is justified twice");
    expect(
      await failure(app, "finish_check", { report: "Relatório.", justifications: [{ gap: "x" }] }),
    ).toContain('needs "reason"');
    expect(await failure(app, "finish_check", { justifications: [] })).toContain("report");
  });

  it("refuses to justify what has to be fixed: an unread page, the inventory", async () => {
    const app = fakeApp();
    await markedPass(app, "Grelha 400x400");
    // the page with the markings was never seen at a readable zoom
    const unread = (await gapsNow(app)).find((g) => g.kind === "unviewed_area");
    if (!unread) throw new Error("no unviewed_area gap");
    const silently = await failure(app, "finish_check", {
      report: "Relatório.",
      justifications: [{ gap: unread.key, reason: "A folha é só a planta, já conhecida." }],
    });
    expect(silently).toContain(`"${unread.key}" cannot be justified, it has to be fixed`);
    expect(silently).toContain(`[${unread.key}] must be fixed`);
    expect(silently).toContain("Regions:");
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
    readThePage(app);

    // a piece the sheet asks for and nobody marked
    app.ctx.commit((p) => ({ ...p, measurements: p.measurements.slice(1) }));
    const missing = (await gapsNow(app)).find((g) => g.kind === "inventory");
    if (!missing) throw new Error("no inventory gap");
    const excused = await failure(app, "finish_check", {
      report: "Relatório.",
      justifications: [{ gap: missing.key, reason: "A segunda grelha não aparece na planta." }],
    });
    expect(excused).toContain(`"${missing.key}" cannot be justified`);
    expect(excused).toContain(`[${missing.key}] must be fixed`);
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();

    // fixed, it closes with nothing to justify
    const itemId = app.project().items[0].id;
    await call(app, "add_markings", { item_id: itemId, points: [{ x: 60, y: 60 }] });
    expect((await call(app, "finish_check", { report: "Relatório." })).finished).toBe(true);
  });

  it("closes only a pass, and only one whose plan was approved", async () => {
    const small = fakeApp();
    expect(await failure(small, "finish_check", { report: "Relatório." })).toContain(
      "No pass is under way",
    );
    const app = fakeApp();
    await call(app, "update_inventory", { entries: [{ source: "Quadro: VE-01" }] });
    expect(await failure(app, "finish_check", { report: "Relatório." })).toContain(
      "no approved plan yet",
    );
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
  });

  it("does not close on a review of a takeoff that changed meanwhile", async () => {
    const app = fakeApp();
    await markedPass(app, "Grelha 400x400");
    readThePage(app);
    const doc = app.ctx.doc;
    let edits = 1;
    // the user deletes a marking while the review waits for the page
    app.ctx.doc = async (drawing) => {
      if (edits-- > 0) app.ctx.commit((p) => ({ ...p, measurements: p.measurements.slice(1) }));
      return doc(drawing);
    };
    expect(await failure(app, "finish_check", { report: "Relatório." })).toContain(
      "The takeoff changed while the check was being closed",
    );
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
    // asked again, the review sees the takeoff as it is now
    expect(await failure(app, "finish_check", { report: "Relatório." })).toContain("Still open");
  });

  it("replaces an earlier closing when the check is closed again", async () => {
    const app = fakeApp();
    await markedPass(app, "Grelha 400x400");
    readThePage(app);
    await call(app, "finish_check", { report: "Primeiro." });
    await call(app, "finish_check", { report: "Segundo." });
    expect(app.project().aiWorkflow?.closing?.report).toBe("Segundo.");
  });
});

describe("a pass that was closed", () => {
  const closedPass = async () => {
    const app = fakeApp();
    const made = await evaporators(app);
    readThePage(app);
    await call(app, "finish_check", {
      report: "Relatório.",
      justifications: (await gapsNow(app)).map((g) => ({ gap: g.key, reason: REASON })),
    });
    expect(passStep(app.project())).toEqual({ kind: "done" });
    return { app, ...made };
  };

  it("is reopened by a change of scope, which drops the closing with the finish", async () => {
    const { app, entryId } = await closedPass();
    // a note corrected is not a change of scope: the closing stands
    await call(app, "update_inventory", { entries: [{ id: entryId, note: "conferido" }] });
    expect(app.project().aiWorkflow?.closing?.justified).toHaveLength(3);
    expect(passStep(app.project())).toEqual({ kind: "done" });

    await call(app, "update_inventory", {
      entries: [{ source: "Chamada: grelha 50x30", note: "vista depois" }],
    });
    const workflow = app.project().aiWorkflow;
    expect(workflow?.finishedAt).toBeUndefined();
    expect(workflow?.closing).toBeUndefined();
    expect(passStep(app.project())).not.toEqual({ kind: "done" });
    expect((await call(app, "get_workflow")).closing).toBeUndefined();
  });

  it("is reopened by a plan put to the user again", async () => {
    const { app } = await closedPass();
    await call(app, "request_plan_approval", { summary: "Plano revisto." });
    expect(app.project().aiWorkflow?.finishedAt).toBeUndefined();
    expect(app.project().aiWorkflow?.closing).toBeUndefined();
  });

  it("shows the person the gaps left open, each with its reason, while they stand", async () => {
    const { app } = await closedPass();
    const rows = () => justifiedGapRows(app.project(), app.ctx.catalog());
    // the two units share the line and the reason: one row for both
    expect(rows().map(({ title, detail, reason }) => ({ title, detail, reason }))).toEqual([
      { title: "Equipamento sem trecho", detail: `${EVAPORATOR} · 2 marcações`, reason: REASON },
      { title: "Marcações fora dos locais", detail: undefined, reason: REASON },
    ]);

    // the person discards the unit outside the room: what was said about it leaves the list
    app.ctx.commit((p) => ({ ...p, measurements: p.measurements.slice(0, 1) }));
    expect(rows().map(({ title, detail }) => ({ title, detail }))).toEqual([
      { title: "Equipamento sem trecho", detail: `${EVAPORATOR} · página 1` },
    ]);

    // a takeoff with no pass, or a pass closed with nothing open, shows nothing
    expect(justifiedGapRows(fakeApp().project(), app.ctx.catalog())).toEqual([]);
  });

  it("stays finished when it was closed before the check had a closing of its own", async () => {
    const app = fakeApp();
    await markedPass(app, "Grelha 400x400");
    // a file saved by an earlier version: finished, with nothing recorded about how
    const saved = migrateProject(
      JSON.parse(
        JSON.stringify({
          ...app.project(),
          aiWorkflow: { ...app.project().aiWorkflow, finishedAt: 5 },
        }),
      ),
    );
    expect(saved.aiWorkflow?.closing).toBeUndefined();
    expect(passStep(saved)).toEqual({ kind: "done" });
    expect(justifiedGapRows(saved, app.ctx.catalog())).toEqual([]);
  });
});

describe("the key of a gap", () => {
  it("is the kind alone when a review lists one of it, and tells apart the others", () => {
    expect(gapKey("outside_locations")).toBe("outside_locations");
    const key = gapKey("off_catalog", "item-1");
    expect(key).toMatch(/^off_catalog:[0-9a-z]+$/);
    expect(gapKey("off_catalog", "item-1")).toBe(key);
    expect(gapKey("off_catalog", "item-2")).not.toBe(key);
    // the page is part of what the gap is about, not glued to the drawing's id
    expect(gapKey("unviewed_area", "d1", 12)).not.toBe(gapKey("unviewed_area", "d11", 2));
  });
});
