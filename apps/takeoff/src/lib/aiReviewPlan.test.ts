import { describe, expect, it } from "vitest";
import { buildAiReviewPlan, PROJECT_REVIEW_SECTION_KEY } from "./aiReviewPlan";
import { emptyCatalogStore } from "./catalog";
import { emptyProject, type Item, type Measurement, type Project, type Zone } from "./types";
import { metricScale } from "./units";

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

const item = (id: string, name: string, extra: Partial<Item> = {}): Item => ({
  id,
  name,
  kind: "count",
  color: "#2855ad",
  group: "Equipamentos",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  ...extra,
});

const measure = (id: string, itemId: string, extra: Partial<Measurement> = {}): Measurement => ({
  id,
  itemId,
  drawingId: "d1",
  page: 0,
  points: [{ x: 20, y: 20 }],
  ai: "suggested",
  ...extra,
});

const zone = (id: string, locationId: string, extra: Partial<Zone> = {}): Zone => ({
  id,
  locationId,
  drawingId: "d1",
  page: 0,
  points: rect(0, 0, 100, 100),
  ai: "suggested",
  ...extra,
});

describe("buildAiReviewPlan", () => {
  it("returns empty sections when there are no pending AI suggestions", () => {
    const project: Project = {
      ...emptyProject(),
      drawings: [{ id: "d1", path: null, name: "Planta.pdf", pages: [{ scale: metricScale(50) }] }],
      activeDrawingId: "d1",
      items: [item("i1", "Grelha")],
      measurements: [
        measure("m1", "i1", { ai: "accepted" }),
        measure("m2", "i1", { ai: undefined }),
      ],
      locations: [{ id: "l1", name: "Sala 1", color: "#2563eb" }],
      zones: [zone("z1", "l1", { ai: "accepted" })],
    };
    const plan = buildAiReviewPlan(project, emptyCatalogStore());
    expect(plan).toEqual({ totalPending: 0, sections: [] });
  });

  it("separates suggestions by location, marks AI-added locals, breaks down parts, and puts Sem local last", () => {
    const catalog = emptyCatalogStore();
    const kit = catalog.kits[0];
    const project: Project = {
      ...emptyProject(),
      drawings: [
        {
          id: "d1",
          path: null,
          name: "Pavimento 1.pdf",
          pages: [{ scale: metricScale(50) }, { scale: null }],
        },
      ],
      activeDrawingId: "d1",
      locations: [
        { id: "loc-new", name: "Sala de Reuniões", color: "#2563eb" },
        { id: "loc-existing", name: "Recepção", color: "#16a34a" },
      ],
      zones: [
        // AI-added local (all regions suggested)
        zone("z-new", "loc-new", { points: rect(0, 0, 100, 100), ai: "suggested" }),
        // Existing human-drawn local (not new)
        zone("z-old", "loc-existing", { points: rect(200, 0, 100, 100), ai: undefined }),
      ],
      items: [
        item("i-evap", "Evaporadora Hi-Wall 18k", { kind: "count", system: "AC" }),
        item("i-copper", "Tubo cobre 3/8", { kind: "linear", system: "AC" }),
        item("i-insul", "Isolamento 3/8", { kind: "linear", system: "AC" }),
        item("i-duct", "Rede de dutos — Insuflamento", {
          kind: "linear",
          derived: "duct",
          system: "Dutos",
        }),
        item("i-vrf", "Sistema VRF — Daikin 12 HP", {
          kind: "linear",
          derived: "vrf",
          system: "VRF",
          vrf: { brand: "daikin", hp: 12 },
        }),
      ],
      measurements: [
        // Inside Sala de Reuniões (loc-new): 2 evaporadoras, 1 kit run (2 linked measurements), 1 duct run
        measure("m-e1", "i-evap", { points: [{ x: 25, y: 25 }] }),
        measure("m-e2", "i-evap", { points: [{ x: 50, y: 50 }] }),
        measure("m-k1", "i-copper", {
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 10 },
          ],
          linkId: "link-1",
          kitId: kit.id,
        }),
        measure("m-k2", "i-insul", {
          points: [
            { x: 10, y: 10 },
            { x: 60, y: 10 },
          ],
          linkId: "link-1",
          kitId: kit.id,
        }),
        measure("m-d1", "i-duct", {
          points: [
            { x: 10, y: 80 },
            { x: 90, y: 80 },
          ],
          duct: {
            a: 40,
            b: 30,
            insulation: "L",
            inner: "S",
            flange: "P",
            rechapeado: false,
            paintRechap: false,
          },
        }),
        // Inside Recepção (loc-existing): 1 VRF branch
        measure("m-v1", "i-vrf", {
          points: [
            { x: 220, y: 20 },
            { x: 280, y: 20 },
          ],
          vrf: { role: "branch", hp: 2, curves: 2 },
        }),
        // Outside every zone (Sem local, on page 2 without scale)
        measure("m-out", "i-copper", {
          page: 1,
          points: [
            { x: 400, y: 400 },
            { x: 500, y: 400 },
          ],
        }),
      ],
    };

    const plan = buildAiReviewPlan(project, catalog);
    expect(plan.totalPending).toBe(8);
    expect(plan.sections.map((s) => s.name)).toEqual(["Recepção", "Sala de Reuniões", "Sem local"]);

    const recep = plan.sections[0];
    expect(recep.isNewLocation).toBe(false);
    expect(recep.ids).toEqual(["m-v1"]);
    expect(recep.parts.map((p) => p.kind)).toEqual(["vrf"]);
    if (recep.parts[0].kind === "vrf") {
      expect(recep.parts[0].entries[0].detail).toBe("Evap. 2 HP");
    }

    const sala = plan.sections[1];
    expect(sala.isNewLocation).toBe(true);
    expect(sala.pendingCount).toBe(6);
    expect(sala.parts.map((p) => p.kind)).toEqual(["zone", "item", "kit", "duct"]);
    expect(new Set(sala.ids)).toEqual(new Set(["z-new", "m-e1", "m-e2", "m-k1", "m-k2", "m-d1"]));

    const kitPart = sala.parts.find((p) => p.kind === "kit");
    expect(kitPart?.kind).toBe("kit");
    if (kitPart?.kind === "kit") {
      expect(kitPart.title).toBe(kit.name);
      expect(kitPart.runs).toHaveLength(1);
      expect(kitPart.runs[0].members).toHaveLength(2);
      expect(kitPart.ids).toEqual(["m-k1", "m-k2"]);
    }

    const ductPart = sala.parts.find((p) => p.kind === "duct");
    expect(ductPart?.kind).toBe("duct");
    if (ductPart?.kind === "duct") {
      expect(ductPart.entries[0].detail).toContain("40×30 cm");
    }

    const unlocated = plan.sections[2];
    expect(unlocated.key).toBe("");
    expect(unlocated.locationId).toBeNull();
    expect(unlocated.isNewLocation).toBe(false);
    expect(unlocated.ids).toEqual(["m-out"]);
    expect(unlocated.parts[0].kind).toBe("item");
    if (unlocated.parts[0].kind === "item") {
      expect(unlocated.parts[0].unscaled).toBe(1);
      expect(unlocated.parts[0].summary).toContain("sem escala");
    }
  });

  it("keeps linked kit members together in the same section and orders active drawing first", () => {
    const catalog = emptyCatalogStore();
    const project: Project = {
      ...emptyProject(),
      drawings: [
        { id: "d1", path: null, name: "A.pdf", pages: [{ scale: metricScale(50) }] },
        { id: "d2", path: null, name: "B.pdf", pages: [{ scale: metricScale(50) }] },
      ],
      activeDrawingId: "d2",
      locations: [
        { id: "l1", name: "Andar 1", color: "#2563eb" },
        { id: "l2", name: "Andar 2", color: "#16a34a" },
      ],
      zones: [
        zone("z1", "l1", { drawingId: "d1", points: rect(0, 0, 100, 100) }),
        zone("z2", "l2", { drawingId: "d2", points: rect(0, 0, 100, 100) }),
      ],
      items: [item("i1", "Grelha")],
      measurements: [],
    };

    const plan = buildAiReviewPlan(project, catalog);
    expect(plan.sections.map((s) => s.name)).toEqual(["Andar 2", "Andar 1"]);
    expect(plan.sections[0].focusTarget?.drawingId).toBe("d2");
    expect(plan.sections[1].focusTarget?.drawingId).toBe("d1");
  });

  it("places pending proposals into their location or the project-wide section and respects locationId overrides", () => {
    const catalog = emptyCatalogStore();
    const project: Project = {
      ...emptyProject(),
      drawings: [{ id: "d1", path: null, name: "A.pdf", pages: [{ scale: metricScale(50) }] }],
      activeDrawingId: "d1",
      locations: [
        { id: "hall", name: "Hall Corredor", color: "#fb923c" },
        { id: "apt", name: "Apartamento", color: "#38bdf8" },
      ],
      zones: [
        zone("z-hall", "hall", { ai: undefined, points: rect(0, 0, 100, 100) }),
        zone("z-apt", "apt", { ai: undefined, points: rect(200, 0, 100, 100) }),
      ],
      items: [item("i1", "Tubo 1/4", { kind: "linear", system: "AC Infra" })],
      measurements: [
        // Physically in Hall, explicitly attributed to Apartamento
        measure("m-sug", "i1", {
          points: [
            { x: 10, y: 10 },
            { x: 50, y: 10 },
          ],
          locationId: "apt",
        }),
        // Human-drawn measurement in Hall with a pending update proposal
        measure("m-human", "i1", {
          ai: undefined,
          points: [
            { x: 10, y: 40 },
            { x: 80, y: 40 },
          ],
        }),
      ],
      aiProposals: [
        {
          id: "pr-move",
          kind: "update_markings",
          ids: ["m-human"],
          patch: { locationId: "apt" },
          reason: "Atribuir ao apartamento",
        },
        {
          id: "pr-sys",
          kind: "delete_system",
          system: "AC Infra",
          reason: "Fora de escopo",
        },
      ],
    };

    const plan = buildAiReviewPlan(project, catalog);
    expect(plan.totalPending).toBe(3);
    expect(plan.sections.map((s) => s.key)).toEqual([PROJECT_REVIEW_SECTION_KEY, "apt", "hall"]);

    const sysSec = plan.sections[0];
    expect(sysSec.name).toBe("Itens e sistemas");
    expect(sysSec.parts[0]).toMatchObject({
      kind: "proposal",
      proposalId: "pr-sys",
      action: "delete",
      ids: ["pr-sys"],
    });

    const aptSec = plan.sections[1];
    expect(aptSec.ids).toEqual(["m-sug"]);

    const hallSec = plan.sections[2];
    expect(hallSec.parts[0]).toMatchObject({
      kind: "proposal",
      proposalId: "pr-move",
      action: "update",
      ids: ["pr-move"],
      highlightIds: ["m-human"],
    });
  });
});
