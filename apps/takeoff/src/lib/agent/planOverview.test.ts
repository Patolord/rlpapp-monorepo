import { describe, expect, it } from "vitest";
import { emptyProject, type Item, type Project } from "../types";
import { metricScale } from "../units";
import {
  isLongPlanSummary,
  pageRanges,
  pagesByScale,
  planOverview,
  planSnapshot,
} from "./planOverview";

const line = (id: string, name: string, system?: string): Item => ({
  id,
  name,
  kind: "count",
  color: "#000",
  group: "Geral",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  ...(system ? { system } : {}),
});

const zone = (id: string, locationId: string) => ({
  id,
  locationId,
  drawingId: "d1",
  page: 0,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ],
});

/** A takeoff with a plan put up: two drawings, two locations, two disciplines, five entries. */
const planned = (over: Partial<Project> = {}): Project => ({
  ...emptyProject(),
  system: "Climatização",
  drawings: [
    {
      id: "d1",
      path: null,
      name: "HVAC-01.pdf",
      pages: [
        { scale: metricScale(50) },
        { scale: metricScale(50) },
        { scale: null },
        { scale: metricScale(75) },
      ],
    },
    { id: "d2", path: null, name: "Cobertura.pdf", pages: [{ scale: null }] },
  ],
  items: [line("i1", "Grelha 400x400", "Exaustão"), line("i2", "Split 12.000")],
  locations: [
    { id: "l1", name: "Sala", color: "#111" },
    { id: "l2", name: "Corredor", color: "#222" },
  ],
  zones: [zone("z1", "l1"), zone("z2", "l1")],
  aiWorkflow: {
    inventory: [
      { id: "e1", source: "Quadro: grelha 400x400 (x2)", itemId: "i1", quantity: 2 },
      { id: "e2", source: "Quadro: split 12.000", kitId: "k1", quantity: 3, note: "inverter" },
      { id: "e3", source: "Chamada: veneziana", note: "  por outros  " },
      { id: "e4", source: "Chamada: damper corta-fogo" },
      { id: "e5", source: "Quadro: VE-02", itemId: "gone" },
    ],
    checkpoint: { status: "requested", summary: "Escala 1:50 conferida.", requestedAt: 1 },
  },
  ...over,
});

const kits = [{ id: "k1", name: "Split até 12.000 BTU" }];

describe("planOverview", () => {
  it("lists the scale of each page, and the pages that have none", () => {
    const plan = planOverview(planned(), kits);
    expect(plan.drawings).toEqual([
      {
        id: "d1",
        name: "HVAC-01.pdf",
        scaled: [
          { page: 1, scale: "1:50" },
          { page: 2, scale: "1:50" },
          { page: 4, scale: "1:75" },
        ],
        unscaled: [3],
      },
      { id: "d2", name: "Cobertura.pdf", scaled: [], unscaled: [1] },
    ]);
    expect(plan.counts.scaledPages).toBe(3);
    expect(pagesByScale(plan.drawings[0])).toEqual([
      { scale: "1:50", pages: "1-2" },
      { scale: "1:75", pages: "4" },
    ]);
    expect(pagesByScale(plan.drawings[1])).toEqual([]);
  });

  it("lists the locations with their regions and the disciplines with their lines", () => {
    const plan = planOverview(planned(), kits);
    expect(plan.locations).toEqual([
      { id: "l1", name: "Sala", regions: 2 },
      // created but not drawn yet: the card points it out
      { id: "l2", name: "Corredor", regions: 0 },
    ]);
    // a line with no discipline of its own goes to the takeoff's
    expect(plan.disciplines).toEqual(
      expect.arrayContaining([
        { name: "Exaustão", items: 1 },
        { name: "Climatização", items: 1 },
      ]),
    );
    expect(plan.disciplines).toHaveLength(2);
    expect(plan.summary).toBe("Escala 1:50 conferida.");
  });

  it("says what each inventory entry is tied to, and flags the ones nothing accounts for", () => {
    const plan = planOverview(planned(), kits);
    const byId = new Map(plan.inventory.map((row) => [row.id, row]));
    expect(byId.get("e1")).toEqual({
      id: "e1",
      source: "Quadro: grelha 400x400 (x2)",
      tie: { kind: "item", name: "Grelha 400x400", discipline: "Exaustão" },
      quantity: 2,
      flagged: false,
    });
    // a kit, with the note it also carries
    expect(byId.get("e2")).toMatchObject({
      tie: { kind: "kit", name: "Split até 12.000 BTU" },
      note: "inverter",
      quantity: 3,
      flagged: false,
    });
    // left out on purpose: the note is the explanation, and no quantity was written
    expect(byId.get("e3")).toEqual({
      id: "e3",
      source: "Chamada: veneziana",
      tie: { kind: "note" },
      note: "por outros",
      flagged: false,
    });
    expect(byId.get("e4")).toMatchObject({ tie: { kind: "none", why: "untied" }, flagged: true });
    // tied to a line that was deleted since
    expect(byId.get("e5")).toMatchObject({
      tie: { kind: "none", why: "line_gone" },
      flagged: true,
    });
    // the flagged ones first, each group in the order it was read
    expect(plan.inventory.map((row) => row.id)).toEqual(["e4", "e5", "e1", "e2", "e3"]);
    expect(plan.counts).toMatchObject({
      locations: 2,
      disciplines: 2,
      inventory: 5,
      notes: 1,
      flagged: 2,
    });
  });

  it("flags an entry whose kit is not in the catalog", () => {
    const plan = planOverview(planned());
    expect(plan.inventory.find((row) => row.id === "e2")).toMatchObject({
      tie: { kind: "none", why: "kit_gone" },
      flagged: true,
    });
    expect(plan.counts.flagged).toBe(3);
  });

  it("is empty, not broken, for a takeoff with no pass", () => {
    const plan = planOverview(emptyProject());
    expect(plan).toMatchObject({
      summary: "",
      drawings: [],
      locations: [],
      inventory: [],
      counts: { scaledPages: 0, locations: 0, inventory: 0, notes: 0, flagged: 0 },
    });
  });
});

describe("planSnapshot", () => {
  it("is what the plan held, in the small form the backend keeps", () => {
    expect(planSnapshot(planned())).toEqual({
      summary: "Escala 1:50 conferida.",
      locations: 2,
      disciplines: 2,
      inventory: 5,
      notes: 1,
    });
  });

  it("clips a summary longer than the backend takes, and is null with no plan", () => {
    const long = planned();
    const workflow = long.aiWorkflow;
    if (!workflow?.checkpoint) throw new Error("no plan");
    const snapshot = planSnapshot({
      ...long,
      aiWorkflow: {
        ...workflow,
        checkpoint: { ...workflow.checkpoint, summary: "x".repeat(9000) },
      },
    });
    expect(snapshot?.summary).toHaveLength(6000);
    expect(planSnapshot(emptyProject())).toBeNull();
    expect(planSnapshot({ ...emptyProject(), aiWorkflow: { inventory: [] } })).toBeNull();
  });
});

describe("what the card shows", () => {
  it("writes page numbers as runs", () => {
    expect(pageRanges([1, 2, 3, 5, 8, 9])).toBe("1-3, 5, 8-9");
    expect(pageRanges([4])).toBe("4");
    expect(pageRanges([3, 1, 2, 2])).toBe("1-3");
    expect(pageRanges([])).toBe("");
  });

  it("opens a long summary only on request", () => {
    expect(isLongPlanSummary("Escala 1:50, 1 local, 1 linha.")).toBe(false);
    expect(isLongPlanSummary("x".repeat(421))).toBe(true);
    expect(isLongPlanSummary("a\nb\nc\nd\ne\nf\ng")).toBe(true);
  });
});
