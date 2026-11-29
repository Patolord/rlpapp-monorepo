import { beforeEach, describe, expect, it } from "vitest";
import { aiStats } from "../lib/aiReview";
import { PROJECT_REVIEW_SECTION_KEY } from "../lib/aiReviewPlan";
import { emptyProject, type Measurement, type Project, type Zone } from "../lib/types";
import { useStore } from "./index";

const mark = (id: string, x: number, extra: Partial<Measurement> = {}): Measurement => ({
  id,
  itemId: "i1",
  drawingId: "d1",
  page: 0,
  points: [{ x, y: 10 }],
  ai: "suggested",
  ...extra,
});

const region: Zone = {
  id: "z1",
  locationId: "l1",
  drawingId: "d1",
  page: 0,
  points: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ],
  ai: "suggested",
};

function open(patch: Partial<Project> = {}) {
  useStore.getState().resetProject({
    ...emptyProject(),
    drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [{ scale: null }] }],
    activeDrawingId: "d1",
    items: [
      {
        id: "i1",
        name: "Grelha",
        kind: "count",
        color: "#fff",
        group: "Geral",
        materialPrice: 0,
        laborPrice: 0,
        wastePct: 0,
      },
    ],
    measurements: [mark("a", 10), mark("b", 50), mark("c", 90)],
    locations: [{ id: "l1", name: "Sala", color: "#fff" }],
    zones: [region],
    ...patch,
  });
}

const state = (id: string) =>
  [...useStore.getState().project.measurements, ...useStore.getState().project.zones].find(
    (x) => x.id === id,
  )?.ai;

describe("reviewing AI suggestions in the store", () => {
  beforeEach(() => open());

  it("counts a moved or reshaped suggestion as accepted with a correction", () => {
    const s = useStore.getState();
    s.moveMeasurements(["a"], 5, 0);
    s.setPoints(
      "z1",
      region.points.map((p) => ({ x: p.x + 1, y: p.y })),
    );
    expect(state("a")).toBe("edited");
    expect(state("z1")).toBe("edited");
    expect(state("b")).toBe("suggested");
    expect(aiStats(useStore.getState().project)).toEqual({
      pending: 2,
      accepted: 0,
      edited: 2,
      rejected: 0,
    });
  });

  it("counts a deleted pending suggestion as rejected, and undo takes the count back", () => {
    const s = useStore.getState();
    s.acceptAiSuggestions(["b"]);
    s.removeMeasurements(["a", "b"]);
    // "a" was pending (a rejection); "b" had been accepted (just a deletion)
    expect(useStore.getState().project.aiRejected).toBe(1);
    useStore.getState().undo();
    expect(useStore.getState().project.aiRejected).toBeUndefined();
    expect(state("a")).toBe("suggested");
  });

  it("counts the pending suggestions of a deleted item as rejected", () => {
    const s = useStore.getState();
    s.acceptAiSuggestions(["a"]);
    s.removeItem("i1");
    // "b" and "c" were still waiting; "a" had been accepted
    expect(useStore.getState().project.measurements).toEqual([]);
    expect(useStore.getState().project.aiRejected).toBe(2);
  });

  it("accepts and discards a selection or everything, each as one undo step", () => {
    const s = useStore.getState();
    s.acceptAiSuggestions(["a"]);
    expect(state("a")).toBe("accepted");
    s.setSelection(["b", "c"]);
    s.rejectAiSuggestions(["b"]);
    expect(useStore.getState().project.measurements.map((m) => m.id)).toEqual(["a", "c"]);
    expect(useStore.getState().selection).toEqual(["c"]);
    useStore.getState().acceptAiSuggestions();
    expect(aiStats(useStore.getState().project)).toEqual({
      pending: 0,
      accepted: 3,
      edited: 0,
      rejected: 1,
    });
    useStore.getState().undo();
    expect(state("c")).toBe("suggested");
    expect(state("z1")).toBe("suggested");
  });

  it("drops the emptied location, and its filter, when its only region is discarded", () => {
    useStore.getState().setZoneFilter("l1");
    useStore.getState().rejectAiSuggestions(["z1"]);
    expect(useStore.getState().project.locations).toEqual([]);
    expect(useStore.getState().zoneFilter).toBeNull();
  });

  it("makes a copy the user's own marking, not a suggestion", () => {
    const s = useStore.getState();
    s.setSelection(["a", "z1"]);
    s.duplicateSelection({ x: 20, y: 20 });
    const { project, selection } = useStore.getState();
    const copies = [...project.measurements, ...project.zones].filter((x) =>
      selection.includes(x.id),
    );
    expect(copies).toHaveLength(2);
    expect(copies.every((x) => x.ai === undefined)).toBe(true);
    expect(state("a")).toBe("suggested");
  });

  it("cleans up dangling activeItemId, selection and zoneFilter on commit (e.g. AI erase)", () => {
    const s = useStore.getState();
    s.setActiveItem("i1");
    s.setSelection(["a", "z1"]);
    s.setZoneFilter("l1");
    s.commit((p) => ({
      ...p,
      items: [],
      measurements: [],
      locations: [],
      zones: [],
    }));
    expect(useStore.getState().activeItemId).toBeNull();
    expect(useStore.getState().selection).toEqual([]);
    expect(useStore.getState().zoneFilter).toBeNull();

    // undo restores everything cleanly
    useStore.getState().undo();
    expect(useStore.getState().project.items).toHaveLength(1);
    expect(useStore.getState().project.locations).toHaveLength(1);

    // "Sem local" filter ("") is preserved when locations are deleted
    useStore.getState().setZoneFilter("");
    useStore.getState().commit((p) => ({ ...p, locations: [], zones: [] }));
    expect(useStore.getState().zoneFilter).toBe("");
  });

  it("reassigns pending measurements to another compatible item in one undoable step", () => {
    const s = useStore.getState();
    const otherId = s.addItem({ kind: "count", name: "Difusor 4 vias" });
    const linearId = s.addItem({ kind: "linear", name: "Tubo cobre" });

    // mismatched kind is ignored
    s.reassignMeasurements(["a"], linearId);
    expect(useStore.getState().project.measurements.find((m) => m.id === "a")?.itemId).toBe("i1");

    // compatible kind succeeds and preserves pending state so user can still accept/discard
    s.reassignMeasurements(["a", "b"], otherId);
    expect(useStore.getState().project.measurements.find((m) => m.id === "a")?.itemId).toBe(
      otherId,
    );
    expect(useStore.getState().project.measurements.find((m) => m.id === "b")?.itemId).toBe(
      otherId,
    );
    expect(state("a")).toBe("suggested");

    useStore.getState().undo();
    expect(useStore.getState().project.measurements.find((m) => m.id === "a")?.itemId).toBe("i1");
  });

  it("syncs zoneFilter with aiReview panel isolation and cleans up on close or completion", () => {
    const s = useStore.getState();
    s.setAiReviewOpen(true);
    s.setAiReviewSectionKey("l1");
    expect(useStore.getState().aiReviewOpen).toBe(true);
    expect(useStore.getState().zoneFilter).toBe("l1");

    // turning off isolation restores all locations
    s.setAiReviewIsolate(false);
    expect(useStore.getState().zoneFilter).toBeNull();

    // turning isolation back on reapplies the active review local
    s.setAiReviewIsolate(true);
    expect(useStore.getState().zoneFilter).toBe("l1");

    // closing the review panel clears the isolation filter
    s.setAiReviewOpen(false);
    expect(useStore.getState().aiReviewOpen).toBe(false);
    expect(useStore.getState().zoneFilter).toBeNull();

    // accepting all remaining suggestions closes the panel and clears isolation
    s.setAiReviewOpen(true);
    s.setAiReviewSectionKey("l1");
    expect(useStore.getState().zoneFilter).toBe("l1");
    s.acceptAiSuggestions();
    expect(useStore.getState().aiReviewOpen).toBe(false);
    expect(useStore.getState().aiReviewSectionKey).toBeNull();
    expect(useStore.getState().zoneFilter).toBeNull();
  });

  it("keeps zoneFilter null when inspecting the project-wide proposals section", () => {
    const s = useStore.getState();
    s.setAiReviewOpen(true);
    s.setAiReviewSectionKey(PROJECT_REVIEW_SECTION_KEY);
    expect(useStore.getState().zoneFilter).toBeNull();
  });

  it("sets and clears explicit location attribution across a kit group in one undo step", () => {
    open({
      locations: [
        { id: "hall", name: "Hall", color: "#fb923c" },
        { id: "apt", name: "Apartamento", color: "#38bdf8" },
      ],
      measurements: [mark("k1", 10, { linkId: "kit-1" }), mark("k2", 10, { linkId: "kit-1" })],
    });
    useStore.getState().setMarkingLocation(["k1"], "apt");
    expect(useStore.getState().project.measurements.map((m) => m.locationId)).toEqual([
      "apt",
      "apt",
    ]);
    useStore.getState().setMarkingLocation(["k1"], undefined);
    expect(useStore.getState().project.measurements.map((m) => m.locationId)).toEqual([
      undefined,
      undefined,
    ]);
    useStore.getState().undo();
    expect(useStore.getState().project.measurements.map((m) => m.locationId)).toEqual([
      "apt",
      "apt",
    ]);
  });

  it("applies and discards staged AI proposals through acceptAiSuggestions / rejectAiSuggestions", () => {
    open({
      measurements: [
        { id: "m-keep", itemId: "i1", drawingId: "d1", page: 0, points: [{ x: 10, y: 10 }] },
      ],
      zones: [{ ...region, ai: undefined }],
      aiProposals: [
        {
          id: "pr-del",
          kind: "delete_markings",
          ids: ["m-keep"],
          reason: "Remover duplicata",
        },
      ],
    });
    useStore.getState().setSelection(["m-keep"]);
    useStore.getState().acceptAiSuggestions(["pr-del"]);
    expect(useStore.getState().project.measurements).toEqual([]);
    expect(useStore.getState().selection).toEqual([]);

    useStore.getState().undo();
    expect(useStore.getState().project.measurements.map((m) => m.id)).toEqual(["m-keep"]);

    useStore.getState().rejectAiSuggestions(["pr-del"]);
    expect(useStore.getState().project.measurements.map((m) => m.id)).toEqual(["m-keep"]);
    expect(useStore.getState().project.aiProposals).toBeUndefined();
    expect(useStore.getState().status).toBe("1 sugestão da IA descartada");
  });
});
