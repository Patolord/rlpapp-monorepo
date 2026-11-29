import { describe, expect, it } from "vitest";
import {
  applyDeleteLocations,
  applyRenameSystem,
  describeAiProposal,
  pendingProposalTargets,
  projectSystems,
  proposalTargets,
  systemScopeOf,
} from "./aiProposals";
import {
  acceptAi,
  acceptanceRate,
  aiStats,
  pendingAiIds,
  pendingAmong,
  rejectAi,
  touchedAi,
} from "./aiReview";
import { emptyProject, type Measurement, type Project, type Zone } from "./types";

const m = (id: string, extra: Partial<Measurement> = {}): Measurement => ({
  id,
  itemId: "i1",
  drawingId: "d1",
  page: 0,
  points: [{ x: 1, y: 1 }],
  ...extra,
});

const z = (id: string, extra: Partial<Zone> = {}): Zone => ({
  id,
  locationId: "l1",
  drawingId: "d1",
  page: 0,
  points: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
  ],
  ...extra,
});

const project = (patch: Partial<Project>): Project => ({
  ...emptyProject(),
  locations: [{ id: "l1", name: "Sala", color: "#fff" }],
  ...patch,
});

describe("aiStats", () => {
  it("counts each review state and the discarded suggestions", () => {
    const p = project({
      measurements: [
        m("a", { ai: "suggested" }),
        m("b", { ai: "accepted" }),
        m("c", { ai: "edited" }),
        m("d"),
      ],
      zones: [z("z1", { ai: "suggested" })],
      aiRejected: 3,
    });
    expect(aiStats(p)).toEqual({ pending: 2, accepted: 1, edited: 1, rejected: 3 });
    expect(acceptanceRate(aiStats(p))).toBeCloseTo(1 / 5);
  });

  it("has no acceptance rate before anything is reviewed", () => {
    expect(acceptanceRate(aiStats(project({ measurements: [m("a", { ai: "suggested" })] })))).toBe(
      null,
    );
  });
});

describe("touchedAi", () => {
  it("turns a pending suggestion into an edited one and leaves the rest", () => {
    expect(touchedAi("suggested")).toBe("edited");
    expect(touchedAi("accepted")).toBe("accepted");
    expect(touchedAi(undefined)).toBeUndefined();
  });
});

describe("pendingAiIds", () => {
  it("lists pending suggestions, optionally of one page", () => {
    const p = project({
      measurements: [m("a", { ai: "suggested" }), m("b", { ai: "suggested", page: 1 }), m("c")],
      zones: [z("z1", { ai: "suggested" }), z("z2", { ai: "accepted" })],
    });
    expect(pendingAiIds(p).sort()).toEqual(["a", "b", "z1"]);
    expect(pendingAiIds(p, { drawingId: "d1", page: 1 })).toEqual(["b"]);
  });
});

describe("acceptAi", () => {
  it("accepts every pending suggestion when no ids are given", () => {
    const p = project({
      measurements: [m("a", { ai: "suggested" }), m("b")],
      zones: [z("z1", { ai: "suggested" })],
    });
    const next = acceptAi(p);
    expect(next.measurements.map((x) => x.ai)).toEqual(["accepted", undefined]);
    expect(next.zones[0].ai).toBe("accepted");
  });

  it("accepts a whole kit group from one of its members", () => {
    const p = project({
      measurements: [
        m("a", { ai: "suggested", linkId: "k" }),
        m("b", { ai: "suggested", linkId: "k" }),
        m("c", { ai: "suggested" }),
      ],
    });
    expect(acceptAi(p, ["a"]).measurements.map((x) => x.ai)).toEqual([
      "accepted",
      "accepted",
      "suggested",
    ]);
  });

  it("returns the same project when nothing is pending", () => {
    const p = project({ measurements: [m("a", { ai: "accepted" })] });
    expect(acceptAi(p)).toBe(p);
    expect(acceptAi(p, ["a"])).toBe(p);
  });
});

describe("rejectAi", () => {
  it("removes pending suggestions, counts them and drops emptied locations", () => {
    const p = project({
      measurements: [m("a", { ai: "suggested" }), m("b"), m("c", { ai: "edited" })],
      zones: [z("z1", { ai: "suggested" })],
    });
    const next = rejectAi(p);
    expect(next.measurements.map((x) => x.id)).toEqual(["b", "c"]);
    expect(next.zones).toEqual([]);
    expect(next.locations).toEqual([]);
    expect(next.aiRejected).toBe(2);
  });

  it("never removes a marking a person drew or already reviewed", () => {
    const p = project({ measurements: [m("a"), m("b", { ai: "accepted" })] });
    expect(rejectAi(p, ["a", "b"])).toBe(p);
  });
});

describe("pendingAmong", () => {
  it("counts the pending suggestions among the ids", () => {
    const p = project({
      measurements: [m("a", { ai: "suggested" }), m("b")],
      zones: [z("z1", { ai: "suggested" })],
    });
    expect(pendingAmong(p, ["a", "b", "z1", "x"])).toBe(2);
  });
});

describe("reviewable AI proposals", () => {
  it("counts pending proposals, applies them on accept and discards them without mutating on reject", () => {
    const p = project({
      locations: [
        { id: "l1", name: "Hall Corredor", color: "#fff" },
        { id: "l2", name: "Apartamento", color: "#0ff" },
      ],
      zones: [z("z1", { locationId: "l1" }), z("z2", { locationId: "l2" })],
      measurements: [m("m1"), m("m2")],
      aiProposals: [
        {
          id: "pr-upd",
          kind: "update_markings",
          ids: ["m1"],
          patch: { locationId: "l2" },
          reason: "Tubulação serve o apartamento",
        },
        {
          id: "pr-del",
          kind: "delete_markings",
          ids: ["m2"],
          reason: "Marcação duplicada",
        },
      ],
    });

    expect(aiStats(p)).toEqual({ pending: 2, accepted: 0, edited: 0, rejected: 0 });
    expect(pendingAiIds(p)).toEqual(["pr-upd", "pr-del"]);
    // pendingProposalTargets is memoized per Project reference
    const targets1 = pendingProposalTargets(p);
    const targets2 = pendingProposalTargets(p);
    expect(targets2).toBe(targets1);
    expect([...targets1.updateIds]).toEqual(["m1"]);
    expect([...targets1.deleteIds]).toEqual(["m2"]);

    // Rejecting pr-del leaves m2 intact and counts 1 rejection
    const afterReject = rejectAi(p, ["pr-del"]);
    expect(afterReject.measurements.map((x) => x.id)).toEqual(["m1", "m2"]);
    expect(afterReject.aiProposals?.map((pr) => pr.id)).toEqual(["pr-upd"]);
    expect(afterReject.aiRejected).toBe(1);

    // Accepting pr-upd applies the location override and counts 1 acceptance
    const afterAccept = acceptAi(afterReject, ["pr-upd"]);
    expect(afterAccept.measurements.find((x) => x.id === "m1")?.locationId).toBe("l2");
    expect(afterAccept.aiProposals).toBeUndefined();
    expect(aiStats(afterAccept)).toEqual({ pending: 0, accepted: 1, edited: 0, rejected: 1 });
  });

  it("does not count a stale marking update invalidated by an earlier bulk-approved deletion", () => {
    const p = project({
      locations: [
        { id: "l1", name: "Hall", color: "#fff" },
        { id: "l2", name: "Apto", color: "#0ff" },
      ],
      zones: [z("z1", { locationId: "l1" }), z("z2", { locationId: "l2" })],
      measurements: [m("m1")],
      aiProposals: [
        { id: "del-l2", kind: "delete_locations", locationIds: ["l2"], regionIds: [] },
        { id: "upd-m1", kind: "update_markings", ids: ["m1"], patch: { locationId: "l2" } },
      ],
    });
    const next = acceptAi(p);
    expect(next.locations.map((l) => l.id)).toEqual(["l1"]);
    expect(next.measurements[0].locationId).toBeUndefined();
    // Only del-l2 actually applied; upd-m1 was invalidated because l2 was deleted
    expect(aiStats(next)).toEqual({ pending: 0, accepted: 1, edited: 0, rejected: 0 });
  });

  it("clears stale locationId overrides when applyDeleteLocations drops a location while others remain", () => {
    const p = project({
      locations: [
        { id: "l1", name: "Hall", color: "#fff" },
        { id: "l2", name: "Apto", color: "#0ff" },
      ],
      zones: [z("z1", { locationId: "l1" }), z("z2", { locationId: "l2" })],
      measurements: [m("m1", { locationId: "l2" })],
    });
    const res = applyDeleteLocations(p, ["l2"]);
    expect(res.project.locations.map((l) => l.id)).toEqual(["l1"]);
    expect(res.project.measurements[0].locationId).toBeUndefined();
  });

  it("does not expand a bound delete_system proposal during bulk approval after a rename", () => {
    const p = project({
      items: [
        {
          id: "iA",
          name: "Item A",
          kind: "count",
          color: "#fff",
          group: "Geral",
          system: "Sis A",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
        {
          id: "iB",
          name: "Item B",
          kind: "count",
          color: "#0ff",
          group: "Geral",
          system: "Sis B",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
      ],
      measurements: [
        { ...m("mA"), itemId: "iA" },
        { ...m("mB"), itemId: "iB" },
      ],
      aiProposals: [
        { id: "ren", kind: "update_system", system: "Sis B", newName: "Sis A" },
        {
          id: "del",
          kind: "delete_system",
          system: "Sis A",
          itemIds: ["iA"],
          measurementIds: ["mA"],
        },
      ],
    });
    const next = acceptAi(p);
    expect(next.items.map((i) => ({ id: i.id, system: i.system }))).toEqual([
      { id: "iB", system: "Sis A" },
    ]);
    expect(next.measurements.map((x) => x.id)).toEqual(["mB"]);
  });

  it("keeps canonical system name in scope, renames implicit Orçamento fallback and trims padded system names", () => {
    const p = project({
      system: "",
      items: [
        {
          id: "i1",
          name: "Default Item",
          kind: "count",
          color: "#fff",
          group: "Geral",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
        {
          id: "i2",
          name: "Padded Item",
          kind: "count",
          color: "#0ff",
          group: "Geral",
          system: " Exaustão ",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
      ],
      measurements: [{ ...m("m1"), itemId: "i1", system: "Exaustão" }],
    });

    // Marking override "Exaustão" on an "Orçamento" item must not hijack Orçamento's canonical name
    expect(systemScopeOf(p, "Orçamento")?.name).toBe("Orçamento");
    expect(projectSystems(p).map((s) => s.name)).toEqual(["Exaustão", "Orçamento"]);

    // Renaming implicit "Orçamento" rewrites inherited items without clobbering project.system
    const renamedFallback = applyRenameSystem(p, "Orçamento", "Ventilação");
    expect(renamedFallback.changed).toBe(true);
    expect(renamedFallback.project.items.find((i) => i.id === "i1")?.system).toBe("Ventilação");
    // Unrelated override to "Exaustão" is preserved
    expect(renamedFallback.project.measurements[0].system).toBe("Exaustão");

    // Renaming "Exaustão" also catches padded " Exaustão " item and matching measurement override
    const renamedPadded = applyRenameSystem(p, "Exaustão", "Extração");
    expect(renamedPadded.project.items.find((i) => i.id === "i2")?.system).toBe("Extração");
    expect(renamedPadded.project.measurements[0].system).toBe("Extração");
  });

  it("applies location-wide hidden/repeat, marks all regions on rename, describes last-contour delete and VRF manualQty", () => {
    const p = project({
      locations: [{ id: "l1", name: "Apto", color: "#fff" }],
      zones: [z("z1", { locationId: "l1" }), z("z2", { locationId: "l1", page: 1 })],
      items: [
        {
          id: "vrf1",
          name: "VRF 01",
          kind: "linear",
          derived: "vrf",
          color: "#fff",
          group: "Sistema VRF",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
        {
          id: "reg1",
          name: "Item Regular",
          kind: "count",
          color: "#0ff",
          group: "Geral",
          materialPrice: 0,
          laborPrice: 0,
          wastePct: 0,
        },
      ],
    });

    // Location-wide hidden/repeat applies to every region of l1 when regionId is omitted
    const hiddenApplied = acceptAi({
      ...p,
      aiProposals: [
        {
          id: "hide-l1",
          kind: "update_location",
          locationId: "l1",
          patch: { hidden: true, repeat: 4 },
        },
      ],
    });
    expect(hiddenApplied.zones.every((zone) => zone.hidden && zone.repeat === 4)).toBe(true);

    // Rename proposal identified via regionId marks all regions of l1
    expect(
      proposalTargets(p, {
        id: "ren-l1",
        kind: "update_location",
        locationId: "l1",
        regionId: "z1",
        patch: { name: "Apto Tipo" },
      }).zoneIds,
    ).toEqual(["z1", "z2"]);

    // Deleting the only contour of a location describes the location deletion
    const singleRegionProj = project({
      locations: [{ id: "l1", name: "Hall", color: "#fff" }],
      zones: [z("z1", { locationId: "l1" })],
    });
    expect(
      describeAiProposal(singleRegionProj, {
        id: "del-z1",
        kind: "delete_locations",
        locationIds: [],
        regionIds: ["z1"],
      }).title,
    ).toBe("Excluir local: Hall");
    // Deleting one of two contours keeps contour-only wording
    expect(
      describeAiProposal(p, {
        id: "del-z1",
        kind: "delete_locations",
        locationIds: [],
        regionIds: ["z1"],
      }).title,
    ).toBe("Excluir 1 contorno de local");

    // VRF manualQty: 0 displays normalized 1; regular item manualQty: 0 displays cleared
    expect(
      describeAiProposal(p, {
        id: "upd-vrf",
        kind: "update_item",
        itemId: "vrf1",
        patch: { manualQty: 0 },
      }).details,
    ).toContain("Qtd. manual: 1");
    expect(
      describeAiProposal(p, {
        id: "upd-reg",
        kind: "update_item",
        itemId: "reg1",
        patch: { manualQty: 0 },
      }).details,
    ).toContain("Remover qtd. manual");
  });
});
