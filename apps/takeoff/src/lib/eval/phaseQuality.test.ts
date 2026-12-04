import { describe, expect, it } from "vitest";
import {
  type AiInventoryEntry,
  emptyProject,
  type Item,
  type Measurement,
  type Project,
  type Zone,
} from "../types";
import { metricScale } from "../units";
import { compareTakeoffs } from "./compare";
import {
  accuracyOf,
  combineQuality,
  type PassEvidence,
  type PhaseSnapshot,
  passQuality,
} from "./phaseQuality";

const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
];

const item = (id: string, name: string, kind: Item["kind"], extra: Partial<Item> = {}): Item => ({
  id,
  name,
  kind,
  color: "#fff",
  group: "Geral",
  materialPrice: 10,
  laborPrice: 0,
  wastePct: 0,
  ...extra,
});

const count = (
  id: string,
  itemId: string,
  x: number,
  y: number,
  drawingId = "c1",
): Measurement => ({
  id,
  itemId,
  drawingId,
  page: 0,
  points: [{ x, y }],
});

const line = (id: string, itemId: string, length: number, drawingId = "c1"): Measurement => ({
  id,
  itemId,
  drawingId,
  page: 0,
  points: [
    { x: 0, y: 0 },
    { x: length, y: 0 },
  ],
});

const zone = (id: string, locationId: string, pts: Zone["points"], drawingId = "c1"): Zone => ({
  id,
  locationId,
  drawingId,
  page: 0,
  points: pts,
});

const snapshot = (phase: PhaseSnapshot["phase"], project: Project, attempt = 1): PhaseSnapshot => ({
  phase,
  attempt,
  project,
});

/** What a person closed: two rooms, grilles, an exhaust fan, a pipe run and a ceiling, at 1:50. */
function reference(): Project {
  return {
    ...emptyProject(),
    name: "Referência",
    drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [{ scale: metricScale(50) }] }],
    activeDrawingId: "d1",
    items: [
      item("grelha", "Grelha 400x200", "count", { materialPrice: 100, catalogId: "cat-grelha" }),
      item("exaustor", "Exaustor", "count", { materialPrice: 1000 }),
      item("tubo", "Tubo de cobre 1/4", "linear", { materialPrice: 20 }),
      item("forro", "Forro", "area", { materialPrice: 5 }),
    ],
    measurements: [
      count("g1", "grelha", 50, 50, "d1"),
      count("g2", "grelha", 150, 50, "d1"),
      count("g3", "grelha", 350, 60, "d1"),
      count("e1", "exaustor", 60, 150, "d1"),
      line("t1", "tubo", 200, "d1"),
      { id: "f1", itemId: "forro", drawingId: "d1", page: 0, points: square(0, 0, 100) },
    ],
    locations: [
      { id: "sala", name: "Sala 101", color: "#fff" },
      { id: "copa", name: "Copa", color: "#fff" },
    ],
    zones: [
      zone("z1", "sala", square(0, 0, 200), "d1"),
      zone("z2", "copa", square(300, 0, 200), "d1"),
    ],
  };
}

/** The same PDF open in the app, with the pass just started. */
function blank(): Project {
  return {
    ...emptyProject(),
    name: "Candidato",
    drawings: [{ id: "c1", path: null, name: "planta.pdf", pages: [{ scale: null }] }],
    activeDrawingId: "c1",
    aiWorkflow: { inventory: [] },
  };
}

const withInventory = (project: Project, inventory: AiInventoryEntry[]): Project => ({
  ...project,
  aiWorkflow: { ...project.aiWorkflow, inventory },
});

/** A pass that got about half of the reference, phase by phase. */
function halfRightPass() {
  const read = withInventory(blank(), [
    { id: "e1", source: "Quadro: grelha 400x200 (x3)", quantity: 3 },
    { id: "e2", source: "Quadro: exaustor" },
    { id: "e3", source: "Chamada: tubo 1/4" },
    { id: "e4", source: "Nota: dreno", note: "por outros" },
  ]);
  const planned: Project = {
    ...withInventory(read, [
      { ...read.aiWorkflow?.inventory[0], id: "e1", source: "grelha", itemId: "ci-grelha" },
      { id: "e2", source: "Quadro: exaustor" },
      { id: "e3", source: "Chamada: tubo 1/4", itemId: "ci-tubo" },
      { id: "e4", source: "Nota: dreno", note: "por outros" },
      // found while planning: not an entry of the reading
      { id: "e5", source: "Chamada: difusor", itemId: "ci-difusor" },
    ]),
    drawings: [{ id: "c1", path: null, name: "planta.pdf", pages: [{ scale: metricScale(50) }] }],
    items: [
      // the reference's catalog material under another name, and two lines off the catalog
      item("ci-grelha", "Grelha de exaustão", "count", { catalogId: "cat-grelha" }),
      item("ci-tubo", "Tubo de cobre 1/4", "linear"),
      item("ci-difusor", "Difusor", "count"),
    ],
    locations: [
      { id: "l1", name: "Sala 101", color: "#fff" },
      { id: "l2", name: "Depósito", color: "#fff" },
    ],
    zones: [zone("cz1", "l1", square(0, 0, 200)), zone("cz2", "l2", square(600, 600, 100))],
  };
  const marked: Project = {
    ...planned,
    measurements: [
      count("a", "ci-grelha", 50, 50),
      count("b", "ci-grelha", 150, 50),
      // a diffuser the reference does not have
      count("c", "ci-difusor", 500, 500),
      // half of the pipe run
      line("t", "ci-tubo", 100),
    ],
  };
  // the audit finds the third grille and takes the diffuser back
  const checked: Project = {
    ...marked,
    measurements: [
      count("a", "ci-grelha", 50, 50),
      count("b", "ci-grelha", 150, 50),
      count("d", "ci-grelha", 350, 60),
      line("t", "ci-tubo", 100),
    ],
  };
  const evidence: PassEvidence = {
    initial: blank(),
    snapshots: [
      snapshot("reading", read),
      snapshot("planning", planned),
      snapshot("marking", marked),
      snapshot("checking", checked),
    ],
    pages: [
      { drawing: "planta.pdf", page: 1, seen: 1 },
      { drawing: "planta.pdf", page: 2, seen: 0.6 },
      { drawing: "planta.pdf", page: 3, seen: 0, outOfScope: true },
    ],
    finalGaps: [
      { kind: "inventory", message: "Exaustor: nothing marked" },
      { kind: "inventory", message: "Dreno: nothing marked" },
      { kind: "unlocated", message: "1 marking outside every location" },
    ],
  };
  return { read, planned, marked, checked, evidence };
}

describe("the quality of each phase of a pass", () => {
  it("judges the reading on the pages read and on what its inventory ended up covering", () => {
    const { reading } = passQuality(reference(), halfRightPass().evidence);
    expect(reading).toEqual({
      // one of the two pages in scope was read in full; the third was left out with a reason
      pagesRead: { hit: 1, total: 2, share: 0.5 },
      pagesOutOfScope: 1,
      meanSeen: 0.8,
      // the entries the reading wrote, not the one the plan added
      inventoryEntries: 4,
      // tied by the plan to the grille (the same catalog material) and to the pipe
      inventoryRecall: { hit: 2, total: 4, share: 0.5 },
      notInInventory: ["Exaustor", "Forro"],
    });
  });

  it("judges the plan on scales, locations and the lines that exist before marking", () => {
    const { planning } = passQuality(reference(), halfRightPass().evidence);
    expect(planning).toMatchObject({
      scales: { hit: 1, total: 1, share: 1 },
      locations: { matched: 1, missed: 1, extra: 1, recall: 0.5, precision: 0.5 },
      lines: { hit: 2, total: 4, share: 0.5 },
      linesMissing: ["Exaustor", "Forro"],
      // the reference has no duct network or VRF system: nothing to judge
      systems: { hit: 0, total: 0, share: null },
      offCatalog: { hit: 2, total: 3 },
    });
  });

  it("judges the marking on counts and lengths as the takeoff stood when it ended", () => {
    const { marking } = passQuality(reference(), halfRightPass().evidence);
    // two grilles right, the third and the fan missed, one diffuser invented
    expect(marking?.counts).toMatchObject({ matched: 2, missed: 2, extra: 1, recall: 0.5 });
    expect(marking?.counts.precision).toBeCloseTo(2 / 3);
    // half the pipe: all of it is right, half is missing
    expect(marking?.lengths.precision).toBe(1);
    expect(marking?.lengths.recall).toBeCloseTo(0.5);
    expect(marking?.lengths.candidate).toBeCloseTo((marking?.lengths.reference ?? 0) / 2);
    expect(marking?.valueError).toBeGreaterThan(0);
  });

  it("judges the checking on the gaps left and on how the accuracy moved while it ran", () => {
    const { marking, checking } = passQuality(reference(), halfRightPass().evidence);
    if (!checking || !marking) throw new Error("no checking");
    expect(checking.gaps).toEqual({ total: 3, byKind: { inventory: 2, unlocated: 1 } });
    expect(checking.before).toEqual(marking);
    expect(checking.after.counts).toMatchObject({ matched: 3, missed: 1, extra: 0, precision: 1 });
    // F1 of the counts from 4/7 to 6/7; the lengths were not touched
    expect(checking.moved.countsF1).toBeCloseTo(2 / 7);
    expect(checking.moved.lengthsF1).toBeCloseTo(0);
    expect(checking.moved.valueError).toBeLessThan(0);
    expect(checking.verdict).toBe("helped");
  });

  it("counts only what the checking itself changed when it sends the pass back to marking", () => {
    const { read, planned, marked } = halfRightPass();
    // the first audit deletes a right grille; marking puts it back; the second changes nothing
    const worse: Project = { ...marked, measurements: marked.measurements.slice(1) };
    const quality = passQuality(reference(), {
      initial: blank(),
      snapshots: [
        snapshot("reading", read),
        snapshot("planning", planned),
        snapshot("marking", marked),
        snapshot("checking", worse),
        snapshot("marking", marked, 2),
        snapshot("checking", marked, 2),
      ],
    });
    // marking is the takeoff its last run left
    expect(quality.marking?.counts.matched).toBe(2);
    expect(quality.checking?.before?.counts.matched).toBe(2);
    expect(quality.checking?.after.counts.matched).toBe(2);
    // where the pass ended is where marking left it, yet the audit itself lost a mark
    expect(quality.checking?.moved.countsF1).toBeLessThan(0);
    expect(quality.checking?.moved.valueError).toBeGreaterThan(0);
    expect(quality.checking?.verdict).toBe("hurt");
    // the review could not be asked: no gap count, not zero
    expect(quality.checking?.gaps).toBeNull();
  });

  it("takes a kit for the lines it makes, before any of them exists", () => {
    const ref: Project = {
      ...reference(),
      items: [item("evap", "Evaporadora 9k", "count"), item("linha", "Linha 1/4", "linear")],
      measurements: [
        { ...count("k1", "evap", 50, 50, "d1"), kitId: "split-9k" },
        { ...line("k2", "linha", 200, "d1"), kitId: "split-9k" },
      ],
    };
    const read = withInventory(blank(), [{ id: "e1", source: "Quadro: split 9k (x1)" }]);
    const planned = withInventory(
      {
        ...read,
        drawings: [
          { id: "c1", path: null, name: "planta.pdf", pages: [{ scale: metricScale(50) }] },
        ],
      },
      [{ id: "e1", source: "Quadro: split 9k (x1)", kitId: "split-9k" }],
    );
    const quality = passQuality(ref, {
      snapshots: [snapshot("reading", read), snapshot("planning", planned)],
    });
    expect(quality.planning?.lines).toEqual({ hit: 2, total: 2, share: 1 });
    expect(quality.planning?.offCatalog).toEqual({ hit: 0, total: 0, share: null });
    expect(quality.reading?.inventoryRecall).toEqual({ hit: 2, total: 2, share: 1 });
    // no reading evidence of pages: nothing to judge, not zero
    expect(quality.reading?.pagesRead).toEqual({ hit: 0, total: 0, share: null });
    expect(quality.reading?.meanSeen).toBeNull();
  });

  it("counts duct networks and VRF systems by kind", () => {
    const ref: Project = {
      ...reference(),
      items: [
        ...reference().items,
        item("rd1", "Rede de dutos 1", "linear", { derived: "duct" }),
        item("rd2", "Rede de dutos 2", "linear", { derived: "duct" }),
        item("vrf1", "Sistema VRF 1", "count", { derived: "vrf" }),
      ],
    };
    const { read, planned } = halfRightPass();
    const withDuct: Project = {
      ...planned,
      items: [...planned.items, item("c-rd", "Rede de dutos A", "linear", { derived: "duct" })],
    };
    const quality = passQuality(ref, {
      snapshots: [snapshot("reading", read), snapshot("planning", withDuct)],
    });
    expect(quality.planning?.systems).toEqual({ hit: 1, total: 3, share: 1 / 3 });
    // a line the app derives is not a line the plan created
    expect(quality.planning?.offCatalog.total).toBe(3);
  });

  it("has every number defined when the reference has nothing of a kind", () => {
    // counts only: no scale, no location, no length, nothing priced
    const ref: Project = {
      ...emptyProject(),
      drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [{ scale: null }] }],
      items: [item("p", "Ponto", "count", { materialPrice: 0 })],
      measurements: [count("p1", "p", 10, 10, "d1")],
    };
    const read = withInventory(blank(), [{ id: "e1", source: "Chamada: ponto" }]);
    const planned: Project = { ...read, items: [item("cp", "Ponto", "count")] };
    const marked: Project = { ...planned, measurements: [count("m1", "cp", 10, 10)] };
    const quality = passQuality(ref, {
      initial: blank(),
      snapshots: [
        snapshot("reading", read),
        snapshot("planning", planned),
        snapshot("marking", marked),
        snapshot("checking", marked),
      ],
      pages: [],
      finalGaps: [],
    });
    expect(quality.reading).toMatchObject({
      pagesRead: { share: null },
      meanSeen: null,
      // the plan tied no entry to a line: what the inventory covers cannot be told
      inventoryRecall: null,
      notInInventory: [],
    });
    expect(quality.planning).toMatchObject({
      scales: { hit: 0, total: 0, share: null },
      // neither side has a location: agreement, as in the comparison
      locations: { matched: 0, missed: 0, extra: 0, recall: 1, precision: 1 },
      lines: { hit: 1, total: 1, share: 1 },
      systems: { share: null },
    });
    expect(quality.marking).toMatchObject({
      counts: { matched: 1, recall: 1, precision: 1 },
      lengths: { matched: 0, reference: 0, candidate: 0, recall: 1, precision: 1 },
      valueError: null,
    });
    // nothing priced: the verdict falls back on the counts
    expect(quality.checking).toMatchObject({
      gaps: { total: 0, byKind: {} },
      moved: { countsF1: 0, valueError: null },
      verdict: "same",
    });

    // a reference with nothing measured at all
    const empty: Project = { ...ref, items: [], measurements: [] };
    const none = passQuality(empty, {
      snapshots: [snapshot("reading", read), snapshot("planning", planned)],
    });
    expect(none.planning?.lines).toEqual({ hit: 0, total: 0, share: null });
    expect(none.marking).toBeUndefined();
    expect(none.checking).toBeUndefined();
    expect(passQuality(ref, { snapshots: [] })).toEqual({});
  });

  it("scores lengths line by line: too long loses precision, too short loses recall", () => {
    const ref: Project = {
      ...reference(),
      items: [item("a", "Tubo A", "linear"), item("b", "Tubo B", "linear")],
      measurements: [line("a1", "a", 200, "d1"), line("b1", "b", 100, "d1")],
    };
    const cand: Project = {
      ...ref,
      measurements: [line("a1", "a", 100, "d1"), line("b1", "b", 200, "d1")],
    };
    const { lengths } = accuracyOf(compareTakeoffs(ref, cand));
    // the totals are equal, yet a third of each side is not in the other
    expect(lengths.candidate).toBeCloseTo(lengths.reference);
    expect(lengths.precision).toBeCloseTo(2 / 3);
    expect(lengths.recall).toBeCloseTo(2 / 3);
  });

  it("combines the passes of a set: sums before the rates, means for errors and counts", () => {
    const one = passQuality(reference(), halfRightPass().evidence);
    const both = combineQuality([one, one]);
    expect(both.reading).toMatchObject({
      pagesRead: { hit: 2, total: 4, share: 0.5 },
      pagesOutOfScope: 2,
      inventoryEntries: 4,
      inventoryRecall: { hit: 4, total: 8, share: 0.5 },
      notInInventory: [],
    });
    expect(both.planning).toMatchObject({
      scales: { hit: 2, total: 2, share: 1 },
      locations: { matched: 2, missed: 2, extra: 2, recall: 0.5 },
      lines: { hit: 4, total: 8, share: 0.5 },
      offCatalog: { hit: 4, total: 6 },
    });
    expect(both.marking?.counts).toMatchObject({ matched: 4, missed: 4, extra: 2, recall: 0.5 });
    expect(both.marking?.lengths.recall).toBeCloseTo(0.5);
    expect(both.marking?.valueError).toBeCloseTo(one.marking?.valueError ?? -1);
    expect(both.checking?.gaps).toEqual({ total: 3, byKind: { inventory: 4, unlocated: 2 } });
    expect(both.checking?.moved.countsF1).toBeCloseTo(2 / 7);
    expect(both.checking?.verdict).toBe("helped");

    // a pass that stopped in the reading adds its pages and nothing else
    const stopped = passQuality(reference(), {
      snapshots: [snapshot("reading", blank())],
      pages: [{ drawing: "planta.pdf", page: 1, seen: 0.25 }],
    });
    const mixed = combineQuality([one, stopped]);
    expect(mixed.reading).toMatchObject({
      pagesRead: { hit: 1, total: 3 },
      inventoryEntries: 2,
      inventoryRecall: { hit: 2, total: 4, share: 0.5 },
    });
    expect(mixed.planning).toEqual(combineQuality([one]).planning);
    expect(combineQuality([])).toEqual({});
  });
});
