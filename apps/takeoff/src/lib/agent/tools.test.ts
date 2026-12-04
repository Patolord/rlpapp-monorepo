import { describe, expect, it } from "vitest";
import { describeAiProposal } from "../aiProposals";
import { acceptAi, aiStats, rejectAi } from "../aiReview";
import { kitMode } from "../kits";
import { totalsByLocation } from "../quantities";
import { emptyProject } from "../types";
import { metricScale } from "../units";
import { catalogEntry, type FakeApp, fakeApp, textRun } from "./testContext";
import { AGENT_TOOLS } from "./tools";

/** Call a tool as the protocol does; the result's JSON text parsed, or its error message. */
async function call(app: FakeApp, name: string, args: Record<string, unknown> = {}) {
  const tool = AGENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const result = await tool.run(args, app.ctx);
  const text = result.content.find((c) => c.type === "text");
  return {
    data: text && text.type === "text" ? JSON.parse(text.text) : null,
    images: result.content.filter((c) => c.type === "image").length,
  };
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

describe("tool definitions", () => {
  it("have unique names, descriptions and object schemas", () => {
    const names = AGENT_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of AGENT_TOOLS) {
      expect(t.description.length).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe("object");
      for (const key of t.inputSchema.required ?? []) {
        expect(t.inputSchema.properties).toHaveProperty(key);
      }
    }
  });
});

describe("reading the takeoff", () => {
  it("describes the drawings, items and review counts", async () => {
    const app = fakeApp();
    await call(app, "set_scale", { ratio: 50 });
    const item = (
      await call(app, "create_item", {
        name: "Grelha",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    await call(app, "add_markings", { item_id: item.item_id, points: [{ x: 10, y: 10 }] });
    const { data } = await call(app, "get_takeoff");
    expect(data).toMatchObject({ name: "Obra teste", client: "Tegra", length_unit: "m" });
    expect(data.drawings[0]).toMatchObject({ id: "d1", name: "planta.pdf", shown_in_app: true });
    expect(data.drawings[0].pages[0]).toMatchObject({
      page: 1,
      width: 1000,
      height: 800,
      scale: { label: "1:50", unit: "m" },
    });
    expect(data.items[0]).toMatchObject({
      name: "Grelha",
      kind: "count",
      quantity: 1,
      markings: 1,
    });
    expect(data.ai_review).toMatchObject({ pending: 1 });
  });

  it("lists a page's markings with their review state", async () => {
    const app = fakeApp();
    const loc = (await call(app, "create_location", { name: "Sala", polygon: square(0, 0, 100) }))
      .data;
    const { data } = await call(app, "list_markings", { page: 1 });
    expect(data.locations).toHaveLength(1);
    expect(data.locations[0]).toMatchObject({
      location_id: loc.location_id,
      location: "Sala",
      ai: "suggested",
    });
    expect(data.measurements).toEqual([]);
  });

  it("returns a picture and where it is on the page", async () => {
    const app = fakeApp();
    const { data, images } = await call(app, "view_page", {
      region: { x: 900, y: 700, w: 400, h: 400 },
      max_px: 800,
      grid: false,
    });
    expect(images).toBe(1);
    // the region is cut to the page
    expect(data.region).toEqual({ x: 900, y: 700, w: 100, h: 100 });
    expect(data.page_size).toEqual({ width: 1000, height: 800 });
    expect(app.views[0].opts).toEqual({ maxPx: 800, grid: false, markings: true });
    expect(await failure(app, "view_page", { region: { x: 5000, y: 0, w: 10, h: 10 } })).toMatch(
      /outside the page/,
    );
  });

  it("filters the page's text by region and by content, and says when there is none", async () => {
    const app = fakeApp({
      doc: {
        text: [
          textRun("SALA 101", 100, 100),
          textRun("Copa", 600, 100),
          textRun("VE-01", 120, 300),
        ],
      },
    });
    const all = (await call(app, "read_text")).data;
    expect(all.runs.map((r: { text: string }) => r.text)).toEqual(["SALA 101", "Copa", "VE-01"]);
    const region = (await call(app, "read_text", { region: { x: 0, y: 0, w: 300, h: 200 } })).data;
    expect(region.runs).toEqual([{ text: "SALA 101", x: 100, y: 100, height: 8 }]);
    expect((await call(app, "read_text", { contains: "sala" })).data.matched).toBe(1);
    expect((await call(fakeApp(), "read_text")).data.note).toMatch(/no selectable text/);
  });

  it("measures a path in page points and in real units", async () => {
    const app = fakeApp();
    const pts = [
      { x: 0, y: 0 },
      { x: 0, y: 100 },
    ];
    expect((await call(app, "measure", { points: pts })).data).toMatchObject({
      length_page_points: 100,
      length: null,
      scale: null,
    });
    await call(app, "set_scale", { ratio: 50 });
    // 100 pt at 1:50 = 100 / 56.69 m
    expect((await call(app, "measure", { points: pts })).data.length).toBeCloseTo(1.764, 2);
  });

  it("returns symbol matches best first", async () => {
    const app = fakeApp({
      doc: {
        hits: [
          { x: 10, y: 10, score: 0.8 },
          { x: 50, y: 50, score: 0.99 },
          { x: 90, y: 90, score: 0.6 },
        ],
      },
    });
    const { data } = await call(app, "find_similar", { box: { x: 40, y: 40, w: 20, h: 20 } });
    expect(data.hits).toEqual([
      { x: 50, y: 50, score: 0.99 },
      { x: 10, y: 10, score: 0.8 },
    ]);
    expect(await failure(app, "find_similar", { box: { x: 0, y: 0, w: 1, h: 1 } })).toMatch(
      /too small/,
    );
  });

  it("searches the catalog and lists kits", async () => {
    const app = fakeApp({
      catalog: {
        saved: [catalogEntry("Grelha 400x200", "pç"), catalogEntry("Tubo de cobre", "m")],
      },
    });
    const { data } = await call(app, "search_catalog", { query: "grelha" });
    expect(data.results).toEqual([
      expect.objectContaining({ name: "Grelha 400x200", kind: "count", material_price: 10 }),
    ]);
    const kits = (await call(app, "list_kits")).data.kits;
    expect(kits.length).toBeGreaterThan(0);
    expect(kits[0]).toHaveProperty("components");
    expect(kits[0]).toHaveProperty("when_to_use", null);
  });

  it("hands the agent the company's rule for each kit, and searches it", async () => {
    const app = fakeApp();
    const kits = app.ctx.catalog().kits;
    kits[0] = { ...kits[0], usage: "Evaporadora VRF com linha 3/8 · 5/8; não no tronco" };
    const { data } = await call(app, "list_kits", { query: "vrf" });
    expect(data.kits).toEqual([
      expect.objectContaining({
        id: kits[0].id,
        when_to_use: "Evaporadora VRF com linha 3/8 · 5/8; não no tronco",
      }),
    ]);
  });
});

describe("marking", () => {
  it("sets a scale by ratio or by calibration and reports the previous one", async () => {
    const app = fakeApp();
    expect((await call(app, "set_scale", { ratio: 50 })).data.scale.label).toBe("1:50");
    const cal = await call(app, "set_scale", {
      calibrate: { a: { x: 0, y: 0 }, b: { x: 0, y: 283.46 }, length: 10 },
    });
    // 283.46 pt for 10 m is 1:100
    expect(cal.data).toMatchObject({ scale: { label: "1:100" }, previous: "1:50" });
    expect(app.project().drawings[0].pages[0].scale?.label).toBe("1:100");
    expect(await failure(app, "set_scale", {})).toMatch(/ratio.*calibrate/);
  });

  it("creates a budget line from the catalog, once", async () => {
    const app = fakeApp({ catalog: { saved: [catalogEntry("Grelha 400x200", "pç")] } });
    const first = (
      await call(app, "create_item", { name: "grelha 400x200", discipline: "Exaustão" })
    ).data;
    expect(first).toMatchObject({
      name: "Grelha 400x200",
      kind: "count",
      created: true,
      from_catalog: true,
      material_price: 10,
    });
    const again = (
      await call(app, "create_item", { name: "Grelha 400x200", discipline: "Exaustão" })
    ).data;
    expect(again).toMatchObject({ item_id: first.item_id, created: false });
    expect(app.project().items).toHaveLength(1);
    // the catalog's unit decides how a catalog material is measured, whatever kind is passed
    const forced = fakeApp({ catalog: { saved: [catalogEntry("Tubo de cobre", "m")] } });
    expect(
      (
        await call(forced, "create_item", {
          name: "Tubo de cobre",
          kind: "count",
          discipline: "Infra AC",
        })
      ).data.kind,
    ).toBe("linear");
    expect(await failure(app, "create_item", { name: "Coisa nova" })).toMatch(/not in the catalog/);
    expect(
      (
        await call(app, "create_item", {
          name: "Coisa nova",
          kind: "linear",
          discipline: "Exaustão",
        })
      ).data,
    ).toMatchObject({ created: true, from_catalog: false, kind: "linear" });
  });

  it("traces a location from a point, and asks for a polygon when the room does not close", async () => {
    const outline = square(100, 100, 200);
    const closed = fakeApp({ doc: { room: { polygon: outline, unbounded: false } } });
    await call(closed, "set_scale", { ratio: 50 });
    const made = (
      await call(closed, "create_location", { name: "Sala 101", point: { x: 200, y: 200 } })
    ).data;
    expect(made).toMatchObject({
      location: "Sala 101",
      new_location: true,
      traced_from_drawing: true,
      vertices: 4,
      area_unit: "m²",
    });
    expect(closed.project().zones[0]).toMatchObject({ points: outline, ai: "suggested", page: 0 });

    const open = fakeApp({ doc: { room: { polygon: outline, unbounded: true } } });
    expect(await failure(open, "create_location", { name: "Hall", point: { x: 1, y: 1 } })).toMatch(
      /does not close/,
    );
    expect(
      await failure(fakeApp(), "create_location", { name: "Hall", point: { x: 1, y: 1 } }),
    ).toMatch(/No enclosed space/);
    expect(open.project().zones).toEqual([]);
    const drawn = (
      await call(open, "create_location", { name: "Hall", polygon: outline, repeat: 4 })
    ).data;
    expect(drawn.traced_from_drawing).toBe(false);
    expect(open.project().zones[0].repeat).toBe(4);
  });

  it("marks nothing when another takeoff was opened while the room was being traced", async () => {
    const other = {
      ...emptyProject(),
      name: "Outra obra",
      drawings: [{ id: "x9", path: "C:/outra/planta.pdf", name: "planta.pdf", pages: [] }],
      activeDrawingId: "x9",
    };
    const app: FakeApp = fakeApp({
      doc: {
        room: { polygon: square(100, 100, 200), unbounded: false },
        whileTracing: () => app.open(other),
      },
    });
    expect(
      await failure(app, "create_location", { name: "Sala 101", point: { x: 200, y: 200 } }),
    ).toMatch(/takeoff changed/);
    expect(app.project()).toBe(other);
    expect(app.project().zones).toEqual([]);
    expect(app.commits).toBe(0);
  });

  it("refuses an outline or a kit run outside the page", async () => {
    const app = fakeApp();
    expect(
      await failure(app, "create_location", { name: "Hall", polygon: square(900, 700, 200) }),
    ).toMatch(/off the page/);
    const kit = app.ctx.catalog().kits.find((k) => kitMode(k) === "linear");
    if (!kit) throw new Error("no linear factory kit");
    expect(
      await failure(app, "add_kit_run", {
        kit_id: kit.id,
        points: [
          { x: -10, y: 10 },
          { x: 100, y: 10 },
        ],
      }),
    ).toMatch(/off the page/);
    expect(app.commits).toBe(0);
  });

  it("joins a location of the same name instead of creating another", async () => {
    const app = fakeApp();
    await call(app, "create_location", { name: "Térreo", polygon: square(0, 0, 50) });
    const second = (
      await call(app, "create_location", { name: " térreo ", polygon: square(60, 0, 50) })
    ).data;
    expect(second.new_location).toBe(false);
    expect(app.project().locations).toHaveLength(1);
    expect(app.project().zones).toHaveLength(2);
  });

  it("adds count marks as suggestions and skips marks placed twice", async () => {
    const app = fakeApp();
    const item = (
      await call(app, "create_item", {
        name: "Grelha",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    const pts = [
      { x: 10, y: 10 },
      { x: 200, y: 10 },
    ];
    const first = (
      await call(app, "add_markings", { item_id: item.item_id, points: pts, label: "G1" })
    ).data;
    expect(first).toMatchObject({ created: 2 });
    const again = (
      await call(app, "add_markings", {
        item_id: item.item_id,
        points: [...pts, { x: 400, y: 10 }],
      })
    ).data;
    expect(again).toMatchObject({ created: 1, skipped_duplicates: 2 });
    expect(app.project().measurements.every((m) => m.ai === "suggested")).toBe(true);
    expect(app.project().measurements[0].label).toBe("G1");
    expect(aiStats(app.project()).pending).toBe(3);
  });

  it("checks the shape against the item's kind and the page", async () => {
    const app = fakeApp();
    const tubo = (
      await call(app, "create_item", {
        name: "Tubo",
        kind: "linear",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    const grelha = (
      await call(app, "create_item", {
        name: "Grelha",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    expect(
      await failure(app, "add_markings", { item_id: tubo.item_id, points: [{ x: 1, y: 1 }] }),
    ).toMatch(/linear item/);
    expect(
      await failure(app, "add_markings", { item_id: grelha.item_id, paths: [[{ x: 1, y: 1 }]] }),
    ).toMatch(/count item/);
    expect(
      await failure(app, "add_markings", { item_id: tubo.item_id, paths: [[{ x: 1, y: 1 }]] }),
    ).toMatch(/at least 2 points/);
    expect(
      await failure(app, "add_markings", { item_id: grelha.item_id, points: [{ x: 5000, y: 1 }] }),
    ).toMatch(/off the page/);
    expect(
      await failure(app, "add_markings", { item_id: "nope", points: [{ x: 1, y: 1 }] }),
    ).toMatch(/No item/);
    const run = (
      await call(app, "add_markings", {
        item_id: tubo.item_id,
        paths: [
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        ],
      })
    ).data;
    expect(run.warning).toMatch(/no scale/);
  });

  it("draws a kit run as one group of suggestions", async () => {
    const app = fakeApp();
    const kit = app.ctx
      .catalog()
      .kits.find((k) => kitMode(k) === "linear" && k.components.length > 1);
    if (!kit) throw new Error("no linear factory kit");
    const { data } = await call(app, "add_kit_run", {
      kit_id: kit.id,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    });
    expect(data.created).toBe(kit.components.length);
    const made = app.project().measurements;
    expect(new Set(made.map((m) => m.linkId)).size).toBe(1);
    expect(made.every((m) => m.ai === "suggested" && m.kitId === kit.id)).toBe(true);
    expect(app.commits).toBe(1);
    expect(await failure(app, "add_kit_run", { kit_id: kit.id, points: [{ x: 0, y: 0 }] })).toMatch(
      /at least 2/,
    );
  });

  it("takes back its own pending suggestions and nothing else", async () => {
    const app = fakeApp({
      project: {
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
        measurements: [
          { id: "humano", itemId: "i1", drawingId: "d1", page: 0, points: [{ x: 1, y: 1 }] },
          {
            id: "aceita",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [{ x: 9, y: 9 }],
            ai: "accepted",
          },
        ],
      },
    });
    const added = (await call(app, "add_markings", { item_id: "i1", points: [{ x: 300, y: 300 }] }))
      .data;
    const { data } = await call(app, "remove_suggestions", {
      ids: [...added.ids, "humano", "aceita"],
    });
    expect(data).toEqual({ removed: added.ids, kept: ["humano", "aceita"] });
    expect(app.project().measurements.map((m) => m.id)).toEqual(["humano", "aceita"]);
    // the agent correcting itself is not the user's verdict
    expect(aiStats(app.project()).rejected).toBe(0);
  });

  it("erases items and all of their measurements (human, accepted and suggested) when asked", async () => {
    const app = fakeApp({
      project: {
        items: [
          {
            id: "i1",
            name: "Grelha",
            kind: "count",
            color: "#fff",
            group: "Bocas de Ar",
            materialPrice: 100,
            laborPrice: 20,
            wastePct: 0,
          },
          {
            id: "i2",
            name: "Difusor",
            kind: "count",
            color: "#0ff",
            group: "Bocas de Ar",
            materialPrice: 150,
            laborPrice: 30,
            wastePct: 0,
          },
        ],
        measurements: [
          { id: "m-human", itemId: "i1", drawingId: "d1", page: 0, points: [{ x: 10, y: 10 }] },
          {
            id: "m-accepted",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [{ x: 20, y: 20 }],
            ai: "accepted",
          },
          {
            id: "m-suggested",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [{ x: 30, y: 30 }],
            ai: "suggested",
          },
          { id: "m-keep", itemId: "i2", drawingId: "d1", page: 0, points: [{ x: 40, y: 40 }] },
        ],
      },
    });
    const { data } = await call(app, "delete_items", {
      item_ids: ["i1", "i1", "nope"],
      reason: "Item fora de escopo",
    });
    expect(data).toMatchObject({
      status: "pending_approval",
      pending_items: [{ id: "i1", name: "Grelha", measurements: 3 }],
      not_found: ["nope"],
    });
    expect(typeof data.proposal_id).toBe("string");
    // Nothing is erased until the user approves in the review flow
    expect(app.project().items.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(app.project().measurements).toHaveLength(4);
    expect(aiStats(app.project()).pending).toBe(2); // m-suggested + the delete proposal
    expect(app.commits).toBe(1);

    // Rejecting discards the proposal without deleting the item
    const rejected = rejectAi(app.project(), [data.proposal_id]);
    expect(rejected.items.map((i) => i.id)).toEqual(["i1", "i2"]);
    expect(rejected.aiProposals).toBeUndefined();

    // Accepting executes the deletion (item + all of its measurements)
    const accepted = acceptAi(app.project(), [data.proposal_id]);
    expect(accepted.items.map((i) => i.id)).toEqual(["i2"]);
    expect(accepted.measurements.map((m) => m.id)).toEqual(["m-keep"]);

    // unknown ids are a no-op commit
    const miss = (await call(app, "delete_items", { item_ids: ["missing"] })).data;
    expect(miss).toEqual({ status: "not_found", pending_items: [], not_found: ["missing"] });
    expect(app.commits).toBe(1);
  });

  it("stages deletion of whole locations by location_id and single regions by region_id for approval", async () => {
    const app = fakeApp({
      project: {
        locations: [
          { id: "loc1", name: "Sala 101", color: "#38bdf8" },
          { id: "loc2", name: "Hall", color: "#fb923c" },
          { id: "loc3", name: "Copa", color: "#a78bfa" },
        ],
        zones: [
          // human-drawn and accepted regions on loc1
          { id: "z1a", locationId: "loc1", drawingId: "d1", page: 0, points: square(0, 0, 50) },
          {
            id: "z1b",
            locationId: "loc1",
            drawingId: "d1",
            page: 0,
            points: square(60, 0, 50),
            ai: "accepted",
          },
          // two regions on loc2: deleting one keeps loc2 alive
          { id: "z2a", locationId: "loc2", drawingId: "d1", page: 0, points: square(0, 60, 50) },
          {
            id: "z2b",
            locationId: "loc2",
            drawingId: "d1",
            page: 0,
            points: square(60, 60, 50),
            ai: "suggested",
          },
          // single region on loc3: deleting it prunes loc3
          {
            id: "z3a",
            locationId: "loc3",
            drawingId: "d1",
            page: 0,
            points: square(120, 0, 50),
            ai: "edited",
          },
        ],
      },
    });
    const { data } = await call(app, "delete_locations", {
      ids: ["loc1", "z2a", "z3a", "unknown"],
    });
    expect(data).toMatchObject({
      status: "pending_approval",
      pending_locations: [
        { id: "loc1", name: "Sala 101" },
        { id: "loc3", name: "Copa" },
      ],
      pending_regions: ["z1a", "z1b", "z2a", "z3a"],
      not_found: ["unknown"],
    });
    // Still present until approved
    expect(app.project().locations.map((l) => l.id)).toEqual(["loc1", "loc2", "loc3"]);
    expect(app.commits).toBe(1);

    // Accepting erases loc1, z2a, z3a and prunes loc3 while keeping loc2/z2b
    const accepted = acceptAi(app.project(), [data.proposal_id]);
    expect(accepted.locations.map((l) => l.id)).toEqual(["loc2"]);
    expect(accepted.zones.map((z) => z.id)).toEqual(["z2b"]);

    // unknown ids do not create an undo step
    const miss = (await call(app, "delete_locations", { ids: ["nope"] })).data;
    expect(miss).toEqual({
      status: "not_found",
      pending_locations: [],
      pending_regions: [],
      not_found: ["nope"],
    });
    expect(app.commits).toBe(1);
  });

  it("stages deletion of human-drawn, accepted and kit-grouped markings via delete_markings", async () => {
    const app = fakeApp({
      project: {
        items: [
          {
            id: "i1",
            name: "Tubo 1/4",
            kind: "linear",
            color: "#fff",
            group: "Tubulações",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
          {
            id: "i2",
            name: "Isolamento",
            kind: "linear",
            color: "#0ff",
            group: "Isolamento",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
        ],
        measurements: [
          {
            id: "m1",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
            ],
            linkId: "kit-1",
          },
          {
            id: "m2",
            itemId: "i2",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
            ],
            linkId: "kit-1",
          },
          {
            id: "m3",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 10, y: 20 },
              { x: 40, y: 20 },
            ],
            ai: "accepted",
          },
        ],
        locations: [{ id: "l1", name: "Sala", color: "#38bdf8" }],
        zones: [{ id: "z1", locationId: "l1", drawingId: "d1", page: 0, points: square(0, 0, 50) }],
      },
    });
    // proposing deletion of one member of kit-1 expands to the whole kit group
    const { data } = await call(app, "delete_markings", { ids: ["m1", "z1", "missing"] });
    expect(data).toMatchObject({
      status: "pending_approval",
      pending_markings: ["m1", "m2", "z1"],
      not_found: ["missing"],
    });
    expect(app.project().measurements).toHaveLength(3);
    expect(app.project().zones).toHaveLength(1);
    expect(app.commits).toBe(1);

    // list_markings surfaces pending_delete flags before approval
    const listed = (await call(app, "list_markings")).data;
    expect(listed.locations[0].pending_delete).toBe(true);
    expect(listed.measurements.find((m: { id: string }) => m.id === "m1").pending_delete).toBe(
      true,
    );
    expect(
      listed.measurements.find((m: { id: string }) => m.id === "m3").pending_delete,
    ).toBeUndefined();

    // remove_suggestions can withdraw a pending proposal by proposal_id
    const withdrawn = (await call(app, "remove_suggestions", { ids: [data.proposal_id] })).data;
    expect(withdrawn).toEqual({ removed: [data.proposal_id], kept: [] });
    expect(app.project().aiProposals).toBeUndefined();

    // Re-stage and accept -> removes kit-1 (m1, m2) + z1 and prunes l1
    const restaged = (await call(app, "delete_markings", { ids: ["m1", "z1"] })).data;
    const accepted = acceptAi(app.project(), [restaged.proposal_id]);
    expect(accepted.measurements.map((m) => m.id)).toEqual(["m3"]);
    expect(accepted.zones).toEqual([]);
    expect(accepted.locations).toEqual([]);
  });

  it("reassigns corridor-crossing apartment piping to Apartamento via update_markings with review approval", async () => {
    const app = fakeApp({
      project: {
        drawings: [
          {
            id: "d1",
            path: null,
            name: "planta.pdf",
            pages: [{ scale: { pointsPerUnit: 10, unit: "m", label: "1:100" } }],
          },
        ],
        locations: [
          { id: "hall", name: "Hall Corredor", color: "#fb923c" },
          { id: "apt", name: "Apartamento 101", color: "#38bdf8" },
        ],
        zones: [
          // Hall Corredor drawn manually by user
          { id: "z-hall", locationId: "hall", drawingId: "d1", page: 0, points: square(0, 0, 200) },
          { id: "z-apt", locationId: "apt", drawingId: "d1", page: 0, points: square(250, 0, 200) },
        ],
        items: [
          {
            id: "pipe",
            name: "Tubo 1/4",
            kind: "linear",
            color: "#0ea5e9",
            group: "Tubulações",
            system: "AC Infra",
            materialPrice: 10,
            laborPrice: 5,
            wastePct: 0,
          },
          {
            id: "insul",
            name: "Isolamento 1/4",
            kind: "linear",
            color: "#22c55e",
            group: "Isolamento",
            system: "AC Infra",
            materialPrice: 8,
            laborPrice: 4,
            wastePct: 0,
          },
        ],
        measurements: [
          // Kit run physically inside Hall Corredor (human-drawn / accepted)
          {
            id: "m-pipe",
            itemId: "pipe",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 20, y: 50 },
              { x: 120, y: 50 },
            ],
            linkId: "kit-run-1",
            ai: "accepted",
          },
          {
            id: "m-insul",
            itemId: "insul",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 20, y: 50 },
              { x: 120, y: 50 },
            ],
            linkId: "kit-run-1",
            ai: "accepted",
          },
        ],
      },
    });

    // Before: both measurements fall under Hall Corredor geometrically
    expect(totalsByLocation(app.project()).get("hall")?.get("pipe")?.qty).toBeCloseTo(10);
    expect(totalsByLocation(app.project()).get("apt")).toBeUndefined();

    // AI proposes moving them to Apartamento 101 (even passing only one kit member expands both)
    const res = (
      await call(app, "update_markings", {
        ids: ["m-pipe"],
        location_id: "apt",
        reason: "Tubulação e isolamento servem o Apartamento 101 embora passem pelo Hall Corredor",
      })
    ).data;
    expect(res).toMatchObject({
      status: "pending_approval",
      pending_markings: ["m-pipe", "m-insul"],
      location: "Apartamento 101",
    });

    // User approves -> Hall Corredor has zero piping/insulation, Apartamento 101 has both
    const approved = acceptAi(app.project(), [res.proposal_id]);
    expect(totalsByLocation(approved).get("hall")).toBeUndefined();
    expect(totalsByLocation(approved).get("apt")?.get("pipe")?.qty).toBeCloseTo(10);
    expect(totalsByLocation(approved).get("apt")?.get("insul")?.qty).toBeCloseTo(10);
    expect(approved.zones.map((z) => z.id)).toEqual(["z-hall", "z-apt"]);
  });

  it("supports explicit location_id on add_markings and direct edits on unreviewed suggestions", async () => {
    const app = fakeApp({
      project: {
        locations: [
          { id: "hall", name: "Hall Corredor", color: "#fb923c" },
          { id: "apt", name: "Apartamento", color: "#38bdf8" },
        ],
        zones: [
          { id: "z-hall", locationId: "hall", drawingId: "d1", page: 0, points: square(0, 0, 200) },
          { id: "z-apt", locationId: "apt", drawingId: "d1", page: 0, points: square(250, 0, 200) },
        ],
      },
    });
    const item = (
      await call(app, "create_item", {
        name: "Tubo 3/8",
        kind: "linear",
        discipline: "AC Infra",
        why_not_catalog: "Teste",
      })
    ).data;

    // Invalid location_id rejected clearly
    expect(
      await failure(app, "add_markings", {
        item_id: item.item_id,
        paths: [
          [
            { x: 10, y: 10 },
            { x: 80, y: 10 },
          ],
        ],
        location_id: "inexistente",
      }),
    ).toMatch(/No location with id/);

    // Explicit location_id on add_markings attributes run inside Hall to Apartamento
    const added = (
      await call(app, "add_markings", {
        item_id: item.item_id,
        paths: [
          [
            { x: 10, y: 10 },
            { x: 80, y: 10 },
          ],
        ],
        location_id: "apt",
      })
    ).data;
    expect(app.project().measurements[0].locationId).toBe("apt");

    const listed = (await call(app, "list_markings")).data;
    expect(listed.measurements[0]).toMatchObject({
      location_id: "apt",
      location: "Apartamento",
      location_override: true,
    });

    // Updating an unreviewed AI suggestion applies directly (no redundant proposal)
    const upd = (
      await call(app, "update_markings", {
        ids: added.ids,
        location_id: null,
        label: "L-01",
      })
    ).data;
    expect(upd.status).toBe("applied_to_suggestions");
    expect(app.project().measurements[0].locationId).toBeUndefined();
    expect(app.project().measurements[0].label).toBe("L-01");
    expect(app.project().aiProposals).toBeUndefined();
  });

  it("proposes and applies update_location, update_item, update_system and delete_system with approval", async () => {
    const app = fakeApp({
      project: {
        system: "AC Infra",
        locations: [{ id: "l1", name: "Corredor", color: "#fb923c" }],
        zones: [
          { id: "z1", locationId: "l1", drawingId: "d1", page: 0, points: square(0, 0, 100) },
        ],
        items: [
          {
            id: "i1",
            name: "Tubo 1/4",
            kind: "linear",
            color: "#0ea5e9",
            group: "Tubulações",
            system: "AC Infra",
            materialPrice: 10,
            laborPrice: 5,
            wastePct: 5,
          },
          {
            id: "i2",
            name: "Exaustor",
            kind: "count",
            color: "#f97316",
            group: "Equipamentos",
            system: "Exaustão",
            materialPrice: 500,
            laborPrice: 100,
            wastePct: 0,
          },
        ],
        measurements: [
          {
            id: "m1",
            itemId: "i1",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 10, y: 10 },
              { x: 50, y: 10 },
            ],
          },
          { id: "m2", itemId: "i2", drawingId: "d1", page: 0, points: [{ x: 20, y: 20 }] },
        ],
      },
    });

    // get_takeoff exposes active systems in budget tab order
    const before = (await call(app, "get_takeoff")).data;
    expect(before.systems.map((s: { name: string }) => s.name)).toEqual(["Exaustão", "AC Infra"]);

    // 1. update_location on human-drawn zone stages proposal
    const locRes = (
      await call(app, "update_location", {
        location_id: "l1",
        region_id: "z1",
        name: "Hall Corredor",
        repeat: 4,
        reason: "Nome conforme legenda e 4 pavimentos tipo",
      })
    ).data;
    expect(locRes.status).toBe("pending_approval");

    // 2. update_item stages proposal
    const itemRes = (
      await call(app, "update_item", {
        item_id: "i1",
        name: 'Tubo de Cobre 1/4" Panqueca',
        waste_pct: 10,
      })
    ).data;
    expect(itemRes.status).toBe("pending_approval");

    // 3. update_system renames discipline tab upon approval
    const renSysRes = (
      await call(app, "update_system", {
        system: "AC Infra",
        new_name: "AC Infraestrutura",
      })
    ).data;
    expect(renSysRes).toMatchObject({
      status: "pending_approval",
      system: "AC Infra",
      new_name: "AC Infraestrutura",
      affected_items: 1,
      affected_markings: 1,
    });

    // 4. delete_system proposes removing an entire discipline tab
    const delSysRes = (
      await call(app, "delete_system", {
        system: "Exaustão",
        reason: "Exaustão fora do escopo deste orçamento",
      })
    ).data;
    expect(delSysRes).toMatchObject({
      status: "pending_approval",
      system: "Exaustão",
      affected_items: [{ id: "i2", name: "Exaustor" }],
      affected_markings: 1,
    });

    // get_takeoff lists all 4 pending proposals
    const mid = (await call(app, "get_takeoff")).data;
    expect(mid.pending_proposals).toHaveLength(4);
    expect(mid.ai_review.pending).toBe(4);

    // Accepting all applies all 4 proposals cleanly
    const final = acceptAi(app.project());
    expect(final.locations[0].name).toBe("Hall Corredor");
    expect(final.zones[0].repeat).toBe(4);
    expect(final.items).toHaveLength(1);
    expect(final.items[0].name).toBe('Tubo de Cobre 1/4" Panqueca');
    expect(final.items[0].wastePct).toBe(10);
    expect(final.items[0].system).toBe("AC Infraestrutura");
    expect(final.system).toBe("AC Infraestrutura");
    expect(final.measurements.map((m) => m.id)).toEqual(["m1"]);
    expect(final.aiProposals).toBeUndefined();
  });
});

describe("memory", () => {
  it("stores what the agent proposes as a proposal, hidden until approved", async () => {
    const app = fakeApp();
    const { data } = await call(app, "propose_memory", {
      kind: "termo",
      text: "VE-01",
      target: "Exaustor",
      scope: "Tegra",
    });
    expect(data.status).toBe("proposta");
    expect(app.memory().entries[0]).toMatchObject({
      status: "proposta",
      origin: "agente",
      source: "Obra teste",
    });
    expect((await call(app, "get_memory")).data.terms).toEqual([]);
    // proposing the same lesson again does not pile it up
    const again = await call(app, "propose_memory", {
      kind: "termo",
      text: "ve-01",
      target: "exaustor",
      scope: "tegra",
    });
    expect(again.data.note).toMatch(/already been proposed/);
    expect(app.memory().entries).toHaveLength(1);
    expect(await failure(app, "propose_memory", { kind: "termo", text: "VE-02" })).toMatch(
      /target/,
    );
  });

  it("hands back the approved entries of the takeoff's client and of an extra scope", async () => {
    const app = fakeApp();
    for (const entry of [
      { kind: "nota" as const, text: "dreno não é escopo" },
      { kind: "termo" as const, text: "VE-01", target: "Exaustor", scope: "Tegra" },
      { kind: "nota" as const, text: "só do projetista", scope: "Projetista X" },
      { kind: "simbolo" as const, text: "Cassete", target: "Cassete 4 vias", image: "AAAA" },
    ]) {
      app.teach(entry);
    }
    const own = await call(app, "get_memory");
    expect(own.data.scopes).toEqual(["Tegra"]);
    expect(own.data.notes).toEqual([{ text: "dreno não é escopo" }]);
    expect(own.data.terms).toEqual([
      { on_drawing: "VE-01", stands_for: "Exaustor", scope: "Tegra" },
    ]);
    expect(own.data.symbols).toEqual([{ picture: 1, shows: "Cassete", item: "Cassete 4 vias" }]);
    expect(own.images).toBe(1);
    const extra = await call(app, "get_memory", { scope: "projetista x" });
    expect(extra.data.notes).toHaveLength(2);
  });
});

describe("pages and drawings", () => {
  it("refuses a page the PDF does not have and a drawing the takeoff does not have", async () => {
    const app = fakeApp();
    expect(await failure(app, "read_text", { page: 3 })).toMatch(/has 1 page/);
    expect(await failure(app, "read_text", { page: 1.5 })).toMatch(/whole number/);
    expect(await failure(app, "read_text", { drawing: "zzz" })).toMatch(/No drawing with id/);
    const closed = fakeApp({ project: { drawings: [], activeDrawingId: null } });
    expect(await failure(closed, "read_text")).toMatch(/No drawing is open/);
  });

  it("sizes a drawing's page list from its PDF when setting a scale on all pages", async () => {
    const app = fakeApp({
      doc: {
        sizes: [
          { w: 10, h: 10 },
          { w: 10, h: 10 },
          { w: 10, h: 10 },
        ],
      },
    });
    await call(app, "set_scale", { page: 2, ratio: 100, all_pages: true });
    expect(app.project().drawings[0].pages.map((p) => p.scale?.label)).toEqual([
      "1:100",
      "1:100",
      "1:100",
    ]);
    expect(app.project().drawings[0].pages[0].scale).toEqual(metricScale(100));
  });
});

describe("keeping the budget straight", () => {
  const catalog = {
    saved: [
      catalogEntry("Ar Condicionado Hi-Wall — Midea 9.000 BTU/h", "pç", {
        group: "Ar Condicionado",
      }),
      catalogEntry("Exaustor — Sicflux SONORA 11", "pç", {
        group: "Ventilação e Exaustão",
        system: "exaustao",
      }),
      catalogEntry('Tubo de Cobre — 1/4"', "m", { group: "Tubulações" }),
      catalogEntry("Duto Flexível — Ø100mm", "m", { group: "Dutos e Conexões" }),
      catalogEntry("Sistema VRF — Trane - áreas comuns (conjunto)", "pç", {
        group: "Ar Condicionado",
      }),
    ],
  };

  it("puts every line on a discipline tab", async () => {
    const app = fakeApp({ catalog });
    // no tab asked for, none from the catalog, none for the takeoff: refused, with the options
    expect(
      await failure(app, "create_item", { name: "Ar Condicionado Hi-Wall — Midea 9.000 BTU/h" }),
    ).toMatch(/Pass "discipline".*Exaustão.*Detecção de Incêndio/);
    // the catalog material's own tab, in its canonical name
    expect(
      (await call(app, "create_item", { name: "Exaustor — Sicflux SONORA 11" })).data,
    ).toMatchObject({ discipline: "Exaustão" });
    // the tab asked for, spelled as the takeoff spells it
    expect(
      (
        await call(app, "create_item", {
          name: "Ar Condicionado Hi-Wall — Midea 9.000 BTU/h",
          discipline: "exaustao",
        })
      ).data,
    ).toMatchObject({ discipline: "Exaustão" });
    // a takeoff of one system lends its own to the lines
    const single = fakeApp({ catalog, project: { system: "Pressurização de Escadas" } });
    expect(
      (await call(single, "create_item", { name: 'Tubo de Cobre — 1/4"' })).data,
    ).toMatchObject({ discipline: "Pressurização de Escadas" });
  });

  it("shows the catalog's equivalents before creating an off-catalog line", async () => {
    const app = fakeApp({ catalog });
    const name = "Evaporadora Split Hi-Wall Daikin FTH09 9.000 BTU/h";
    const refused = await failure(app, "create_item", {
      name,
      kind: "count",
      discipline: "AC Áreas Comuns",
    });
    expect(refused).toMatch(/similar materials/);
    expect(refused.split("\n")[1]).toContain("Ar Condicionado Hi-Wall — Midea 9.000 BTU/h");
    const made = (
      await call(app, "create_item", {
        name,
        kind: "count",
        discipline: "AC Áreas Comuns",
        why_not_catalog: "O catálogo só tem split só frio.",
      })
    ).data;
    expect(made).toMatchObject({ created: true, from_catalog: false });
    // the line exists now: calling again needs neither kind nor reason, and keeps its tab
    expect((await call(app, "create_item", { name })).data).toMatchObject({
      item_id: made.item_id,
      created: false,
      discipline: "AC Áreas Comuns",
    });
    // nothing alike in the catalog: no reason asked for
    expect(
      (
        await call(app, "create_item", {
          name: "Coisa nova",
          kind: "count",
          discipline: "Exaustão",
        })
      ).data,
    ).toMatchObject({ created: true });
  });

  it("searches by function, listing partial matches after the exact ones", async () => {
    const app = fakeApp({ catalog });
    const { data } = await call(app, "search_catalog", { query: "hi-wall daikin 9.000" });
    expect(data.results[0]).toMatchObject({
      name: "Ar Condicionado Hi-Wall — Midea 9.000 BTU/h",
      match: "3/4 words",
    });
    const vrv = await call(app, "search_catalog", { query: "exaustor sonora" });
    expect(vrv.data.results[0]).toMatchObject({ match: "all" });
  });

  it("reviews the takeoff for equipment with no run of its own system, and missing tabs", async () => {
    const app = fakeApp({ catalog });
    await call(app, "set_scale", { ratio: 50 });
    const fan = (await call(app, "create_item", { name: "Exaustor — Sicflux SONORA 11" })).data;
    const duct = (
      await call(app, "create_item", { name: "Duto Flexível — Ø100mm", discipline: "Exaustão" })
    ).data;
    const pipe = (
      await call(app, "create_item", { name: 'Tubo de Cobre — 1/4"', discipline: "Infra AC" })
    ).data;
    await call(app, "add_markings", {
      item_id: fan.item_id,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 500 },
      ],
      label: "E-01",
    });
    // a duct ending 20 pt (0.35 m at 1:50) from the first fan; only a copper pipe of the AC
    // passes by the second, which does not connect an exhaust fan
    await call(app, "add_markings", {
      item_id: duct.item_id,
      paths: [
        [
          { x: 120, y: 100 },
          { x: 300, y: 100 },
        ],
      ],
    });
    await call(app, "add_markings", {
      item_id: pipe.item_id,
      paths: [
        [
          { x: 510, y: 500 },
          { x: 700, y: 500 },
        ],
      ],
    });
    app.ctx.commit((p) => ({
      ...p,
      items: [
        ...p.items,
        { ...p.items[0], id: "loose", name: "Item solto", catalogId: undefined, system: undefined },
      ],
    }));
    const { data } = await call(app, "review_takeoff");
    const kinds = data.gaps.map((g: { kind: string }) => g.kind);
    expect(data.gaps.filter((g: { kind: string }) => g.kind === "equipment_without_run")).toEqual([
      expect.objectContaining({ item: "Exaustor — Sicflux SONORA 11", at: { x: 500, y: 500 } }),
    ]);
    expect(kinds).toContain("no_discipline");
    expect(data.disciplines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ discipline: "Exaustão", pieces: 2, lines: 2 }),
        expect.objectContaining({ discipline: "Infra AC", lines: 1 }),
      ]),
    );
    expect(data.pending_suggestions).toBe(4);
  });

  it("keeps a package of a whole system out unless that package is the scope", async () => {
    const app = fakeApp({ catalog });
    const name = "Sistema VRF — Trane - áreas comuns (conjunto)";
    expect(await failure(app, "create_item", { name, discipline: "AC Áreas Comuns" })).toMatch(
      /whole system[\s\S]*package_ok/,
    );
    expect(
      (await call(app, "create_item", { name, discipline: "AC Áreas Comuns", package_ok: true }))
        .data,
    ).toMatchObject({ created: true, from_catalog: true });
  });

  it("remembers why a line is off the catalog and does not ask again", async () => {
    const app = fakeApp({ catalog });
    const why = "Evaporadora VRF; o catálogo só tem split.";
    const made = (
      await call(app, "create_item", {
        name: "Evaporadora VRF hi-wall Daikin 24.000",
        kind: "count",
        discipline: "AC Áreas Comuns",
        why_not_catalog: why,
      })
    ).data;
    expect(app.project().items.find((i) => i.id === made.item_id)?.offCatalogReason).toBe(why);
    const { data } = await call(app, "review_takeoff");
    expect(data.gaps.map((g: { kind: string }) => g.kind)).not.toContain("off_catalog");
  });

  it("does not question the materials of a company kit as off-catalog", async () => {
    // a detector in the catalog looks like the kit's own "Detector de Fumaça Enderaçável"
    const app = fakeApp({
      catalog: {
        saved: [...catalog.saved, catalogEntry("Detector de Fumaça — Óptico Endereçável", "pç")],
      },
    });
    const kit = app.ctx.catalog().kits.find((k) => k.id === "kit-detector-fumaca");
    expect(kit).toBeDefined();
    await call(app, "add_kit_run", { kit_id: "kit-detector-fumaca", points: [{ x: 50, y: 50 }] });
    const { data } = await call(app, "review_takeoff");
    expect(data.gaps.map((g: { kind: string }) => g.kind)).not.toContain("off_catalog");
  });

  it("checks the inventory the agent read against what it marked", async () => {
    const app = fakeApp({ catalog });
    const fan = (await call(app, "create_item", { name: "Exaustor — Sicflux SONORA 11" })).data;
    await call(app, "add_markings", {
      item_id: fan.item_id,
      points: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
      ],
    });
    const asked = (await call(app, "review_takeoff")).data.gaps.map(
      (g: { kind: string }) => g.kind,
    );
    expect(asked).toContain("no_inventory");
    const { data } = await call(app, "review_takeoff", {
      expected: [
        { source: "Quadro: E-01, 5 unidades", item_id: fan.item_id, quantity: 3 },
        { source: "Rodapé: E-01 do térreo", item_id: fan.item_id, quantity: 2 },
        { source: "Chamada: grelha de insuflamento 50x30 da antecâmara" },
        { source: "Nota: acionador manual V-01", note: "Fica no projeto de elétrica." },
      ],
    });
    const inventory = data.gaps.filter((g: { kind: string }) => g.kind === "inventory");
    expect(inventory.map((g: { message: string }) => g.message)).toEqual([
      expect.stringMatching(/grelha de insuflamento 50x30.*no line/),
      expect.stringMatching(/asks for 5 .* 2 are marked/),
    ]);
    expect(await failure(app, "review_takeoff", { expected: [{ item_id: "x" }] })).toMatch(
      /source/,
    );
  });

  it("points at the parts of the page never seen at a readable zoom", async () => {
    const app = fakeApp({ catalog, doc: { sizes: [{ w: 900, h: 600 }] } });
    // the whole sheet in one picture is an overview: nothing counts as read
    await call(app, "view_page", { max_px: 400 });
    const unviewed = async () =>
      (await call(app, "review_takeoff")).data.gaps.find(
        (g: { kind: string }) => g.kind === "unviewed_area",
      );
    expect((await unviewed()).message).toMatch(/0% seen/);
    // the left half, zoomed in
    await call(app, "view_page", { region: { x: 0, y: 0, w: 450, h: 600 }, max_px: 1400 });
    const second = await unviewed();
    expect(second.message).toMatch(/50% seen/);
    expect(second.regions).toEqual([
      { x: 450, y: 0, w: 450, h: 150 },
      { x: 450, y: 150, w: 450, h: 150 },
      { x: 450, y: 300, w: 450, h: 150 },
      { x: 450, y: 450, w: 450, h: 150 },
    ]);
  });

  it("asks for locations and points at markings outside them", async () => {
    const outline = square(0, 0, 200);
    const app = fakeApp({ catalog, doc: { room: { polygon: outline, unbounded: false } } });
    const fan = (await call(app, "create_item", { name: "Exaustor — Sicflux SONORA 11" })).data;
    await call(app, "add_markings", {
      item_id: fan.item_id,
      points: [
        { x: 100, y: 100 },
        { x: 500, y: 500 },
      ],
    });
    const gapsNow = async () => (await call(app, "review_takeoff")).data.gaps;
    expect((await gapsNow()).map((g: { kind: string }) => g.kind)).toContain("no_locations");
    await call(app, "create_location", {
      name: "WC",
      point: { x: 100, y: 100 },
      ignore_hatch: true,
    });
    expect(app.ignoreThin).toBe(true);
    const gaps = await gapsNow();
    expect(gaps.map((g: { kind: string }) => g.kind)).not.toContain("no_locations");
    expect(gaps.find((g: { kind: string }) => g.kind === "outside_locations").message).toMatch(
      /1 marking.*SONORA 11 \(1\)/,
    );
  });

  it("keeps kit item reassignment scoped to requested member, reports actual updated ids, and returns surviving location_id on merge", async () => {
    const app = fakeApp({
      catalog,
      project: {
        items: [
          {
            id: "pipe",
            name: "Tubo 1/4",
            kind: "linear",
            color: "#38bdf8",
            group: "Tubulações",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
          {
            id: "pipe-new",
            name: "Tubo 3/8",
            kind: "linear",
            color: "#0ea5e9",
            group: "Tubulações",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
          {
            id: "clip",
            name: "Abraçadeira",
            kind: "count",
            color: "#fb923c",
            group: "Acessórios",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
          {
            id: "duct-net",
            name: "Dutos",
            kind: "linear",
            derived: "duct",
            color: "#a78bfa",
            group: "Rede de Dutos",
            materialPrice: 0,
            laborPrice: 0,
            wastePct: 0,
          },
        ],
        locations: [
          { id: "loc-keep", name: "Apartamento", color: "#38bdf8" },
          { id: "loc-merge", name: "Apto Temp", color: "#fb923c" },
        ],
        zones: [
          {
            id: "z-keep",
            locationId: "loc-keep",
            drawingId: "d1",
            page: 0,
            points: square(0, 0, 100),
          },
          {
            id: "z-merge",
            locationId: "loc-merge",
            drawingId: "d1",
            page: 0,
            points: square(200, 0, 100),
            ai: "suggested",
          },
        ],
        measurements: [
          {
            id: "m-pipe",
            itemId: "pipe",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 10, y: 10 },
              { x: 80, y: 10 },
            ],
            linkId: "kit-1",
            ai: "suggested",
          },
          {
            id: "m-clip",
            itemId: "clip",
            drawingId: "d1",
            page: 0,
            points: [{ x: 10, y: 10 }],
            linkId: "kit-1",
            ai: "suggested",
          },
          {
            id: "m-duct",
            itemId: "duct-net",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 10, y: 50 },
              { x: 80, y: 50 },
            ],
            duct: {
              a: 40,
              b: 25,
              insulation: "S",
              inner: "S",
              flange: "P",
              rechapeado: false,
              paintRechap: false,
            },
            ai: "suggested",
          },
        ],
      },
    });

    // Reassigning only m-pipe (linear) succeeds even though kit sibling m-clip is count, and leaves m-clip untouched
    const reassigned = (
      await call(app, "update_markings", { ids: ["m-pipe"], item_id: "pipe-new" })
    ).data;
    expect(reassigned).toMatchObject({ status: "applied_to_suggestions", updated: ["m-pipe"] });
    expect(app.project().measurements.find((m) => m.id === "m-pipe")?.itemId).toBe("pipe-new");
    expect(app.project().measurements.find((m) => m.id === "m-clip")?.itemId).toBe("clip");

    // Unsupported discipline-only update on an unreviewed duct marking reports no_change and empty updated
    const noop = (await call(app, "update_markings", { ids: ["m-duct"], discipline: "Exaustão" }))
      .data;
    expect(noop).toMatchObject({ status: "no_change", updated: [] });

    // Merging unreviewed location loc-merge into existing loc-keep returns surviving location_id loc-keep
    const merged = (
      await call(app, "update_location", { location_id: "loc-merge", name: "Apartamento" })
    ).data;
    expect(merged).toMatchObject({
      status: "applied_to_suggestions",
      location_id: "loc-keep",
      location: "Apartamento",
    });

    // Schema advertises null resets for nullable fields on update tools
    const updateTool = AGENT_TOOLS.find((t) => t.name === "update_markings");
    expect(updateTool?.inputSchema.properties?.location_id.type).toEqual(["string", "null"]);
    expect(updateTool?.inputSchema.properties?.discipline.type).toEqual(["string", "null"]);
    expect(updateTool?.inputSchema.properties?.label.type).toEqual(["string", "null"]);
    const updateItemTool = AGENT_TOOLS.find((t) => t.name === "update_item");
    expect(updateItemTool?.inputSchema.properties?.discipline.type).toEqual(["string", "null"]);
    expect(updateItemTool?.inputSchema.properties?.manual_qty.type).toEqual(["number", "null"]);
  });

  it("attributes 3-space apartment materials (apartment + corridor + technical area) cleanly with kit deduplication and region-id fallback", async () => {
    const app = fakeApp({
      project: {
        drawings: [
          {
            id: "d1",
            path: "/planta.pdf",
            name: "planta.pdf",
            pages: [{ scale: metricScale(50) }],
          },
        ],
        activeDrawingId: "d1",
        locations: [
          { id: "apt", name: "Apartamento 101", color: "#38bdf8" },
          { id: "hall", name: "Hall Corredor", color: "#fb923c" },
          { id: "tech", name: "Área Técnica", color: "#a78bfa" },
        ],
        zones: [
          { id: "z-apt", locationId: "apt", drawingId: "d1", page: 0, points: square(0, 0, 200) },
          {
            id: "z-hall",
            locationId: "hall",
            drawingId: "d1",
            page: 0,
            points: square(220, 0, 200),
          },
          {
            id: "z-tech",
            locationId: "tech",
            drawingId: "d1",
            page: 0,
            points: square(440, 0, 200),
          },
        ],
        items: [
          {
            id: "pipe",
            name: 'Tubo de cobre 1/4"',
            kind: "linear",
            color: "#ef4444",
            group: "Tubulação",
            materialPrice: 20,
            laborPrice: 10,
            wastePct: 0,
            system: "AC Infraestrutura",
          },
          {
            id: "insul",
            name: "Isolamento elastomérico",
            kind: "linear",
            color: "#3b82f6",
            group: "Tubulação",
            materialPrice: 12,
            laborPrice: 5,
            wastePct: 0,
            system: "AC Infraestrutura",
          },
          {
            id: "cond",
            name: "Condensadora 18.000 BTU",
            kind: "count",
            color: "#22c55e",
            group: "Equipamentos",
            materialPrice: 3500,
            laborPrice: 600,
            wastePct: 0,
            system: "AC Equipamentos",
          },
        ],
        measurements: [
          // Human-drawn kit run inside Hall Corredor
          {
            id: "m-hall-pipe",
            itemId: "pipe",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 240, y: 100 },
              { x: 400, y: 100 },
            ],
            linkId: "kit-hall",
          },
          {
            id: "m-hall-insul",
            itemId: "insul",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 240, y: 100 },
              { x: 400, y: 100 },
            ],
            linkId: "kit-hall",
          },
          // Human-drawn condenser inside Área Técnica
          {
            id: "m-tech-cond",
            itemId: "cond",
            drawingId: "d1",
            page: 0,
            points: [{ x: 500, y: 100 }],
          },
        ],
      },
    });

    // Region id "z-apt" resolves cleanly to location "apt"
    const first = (
      await call(app, "update_markings", {
        ids: ["m-hall-pipe"],
        location_id: "z-apt",
        reason: "Tubulação do corredor atende o Apartamento 101",
      })
    ).data;
    expect(first).toMatchObject({
      status: "pending_approval",
      location: "Apartamento 101",
    });
    expect(first.pending_markings).toEqual(["m-hall-pipe", "m-hall-insul"]);
    expect(app.project().aiProposals).toHaveLength(1);

    // Calling again on the sibling kit member deduplicates instead of adding a second proposal
    const dup = (
      await call(app, "update_markings", {
        ids: ["m-hall-insul"],
        location_id: "apt",
      })
    ).data;
    expect(dup.proposal_id).toBe(first.proposal_id);
    expect(app.project().aiProposals).toHaveLength(1);

    // Moving markings from both Hall Corredor and Área Técnica in one proposal lists both origins
    const combined = (
      await call(app, "update_markings", {
        ids: ["m-hall-pipe", "m-tech-cond"],
        location_id: "apt",
        reason: "Material do corredor e área técnica atende o Apartamento 101",
      })
    ).data;
    const combinedProposal = app.project().aiProposals?.find((p) => p.id === combined.proposal_id);
    expect(combinedProposal).toBeDefined();
    expect(describeAiProposal(app.project(), combinedProposal!).summary).toContain(
      "Local: Hall Corredor, Área Técnica → Apartamento 101",
    );

    // Approving moves all 3 measurements to Apartamento 101 without touching any polygon
    const accepted = acceptAi(app.project());
    const byLoc = totalsByLocation(accepted);
    expect(byLoc.get("hall")).toBeUndefined();
    expect(byLoc.get("tech")).toBeUndefined();
    expect(byLoc.get("apt")?.get("pipe")?.count).toBe(1);
    expect(byLoc.get("apt")?.get("insul")?.count).toBe(1);
    expect(byLoc.get("apt")?.get("cond")?.count).toBe(1);
    expect(accepted.zones.map((z) => z.id)).toEqual(["z-apt", "z-hall", "z-tech"]);
  });
});

describe("read_document", () => {
  const memorial = {
    id: "doc1",
    name: "Memorial.pdf",
    path: "cloud://m",
    kind: "memorial" as const,
    note: "vale para as duas torres",
    addedAt: 1,
  };
  const withMemorial = () =>
    fakeApp({
      project: { documents: [memorial] },
      documents: {
        doc1: {
          pages: [
            { label: "página 1", text: "Memorial descritivo\nSistema de exaustão dos banheiros" },
            { label: "página 2", text: "Escopo\nO dreno não faz parte do fornecimento." },
            { label: "página 3", text: "" },
          ],
        },
      },
    });

  it("is listed by get_takeoff with the user's note", async () => {
    const { data } = await call(withMemorial(), "get_takeoff");
    expect(data.documents).toEqual([
      {
        id: "doc1",
        name: "Memorial.pdf",
        kind: "Memorial descritivo",
        user_note: "vale para as duas torres",
      },
    ]);
    const { data: none } = await call(fakeApp(), "get_takeoff");
    expect(none.documents).toBeUndefined();
  });

  it("searches a document and reads its pages", async () => {
    const app = withMemorial();
    const { data: found } = await call(app, "read_document", {
      document_id: "doc1",
      search: "dreno",
    });
    expect(found).toMatchObject({ name: "Memorial.pdf", page_count: 3, total_hits: 1 });
    expect(found.hits[0]).toMatchObject({ page: 2, label: "página 2" });
    expect(found.hits[0].excerpt).toContain("O dreno não faz parte do fornecimento.");

    const { data: read } = await call(app, "read_document", { document_id: "doc1" });
    expect(read.pages.map((p: { page: number }) => p.page)).toEqual([1, 2]);
    expect(read.pages_without_text).toEqual([3]);
    expect(read.user_note).toBe("vale para as duas torres");
  });

  it("names the documents when the id is wrong, and says when it has no text", async () => {
    expect(await failure(withMemorial(), "read_document", { document_id: "x" })).toContain(
      'doc1 ("Memorial.pdf")',
    );
    expect(await failure(fakeApp(), "read_document", { document_id: "x" })).toContain(
      "no documents",
    );
    const scan = fakeApp({
      project: { documents: [{ ...memorial, id: "s" }] },
      documents: { s: { pages: [{ label: "página 1", text: " " }] } },
    });
    const { data } = await call(scan, "read_document", { document_id: "s" });
    expect(data.note).toContain("no readable text");
  });
});

describe("runs on the drawing's lines", () => {
  // a refrigerant line drawn as an L: (100,100) → (300,100) → (300,250)
  const lShape: [number, number, number, number][] = [
    [100, 100, 300, 100],
    [300, 100, 300, 250],
  ];

  const linearItem = async (app: FakeApp) =>
    (
      await call(app, "create_item", {
        name: "Tubo de cobre",
        kind: "linear",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data.item_id as string;

  it("moves the vertices of a run onto the drawn line and names the ones it kept", async () => {
    const app = fakeApp({ doc: { lines: lShape } });
    const itemId = await linearItem(app);
    const { data } = await call(app, "add_markings", {
      item_id: itemId,
      paths: [
        [
          { x: 103, y: 97 },
          { x: 296, y: 104 },
          { x: 304, y: 246 },
          { x: 500, y: 500 },
        ],
      ],
    });
    expect(app.project().measurements[0].points).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 300, y: 250 },
      { x: 500, y: 500 },
    ]);
    expect(data.vertex_snap).toMatchObject({
      vertices_on_drawn_line: 3,
      vertices_kept_as_given: 1,
      kept: ["paths[0][3]"],
    });
  });

  it("keeps the vertices as given with snap: false, on a page with no lines, and for counts", async () => {
    const off = fakeApp({ doc: { lines: lShape } });
    const given = [
      { x: 103, y: 97 },
      { x: 296, y: 104 },
    ];
    const run = (
      await call(off, "add_markings", {
        item_id: await linearItem(off),
        paths: [given],
        snap: false,
      })
    ).data;
    expect(off.project().measurements[0].points).toEqual(given);
    expect(run.vertex_snap).toMatch(/snap: false/);

    const scan = fakeApp();
    const unsnapped = (
      await call(scan, "add_markings", { item_id: await linearItem(scan), paths: [given] })
    ).data;
    expect(scan.project().measurements[0].points).toEqual(given);
    expect(unsnapped.vertex_snap).toMatch(/no vector lines/);

    const counts = fakeApp({ doc: { lines: lShape } });
    const grille = (
      await call(counts, "create_item", {
        name: "Grelha",
        kind: "count",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    const marked = (
      await call(counts, "add_markings", { item_id: grille.item_id, points: [{ x: 102, y: 102 }] })
    ).data;
    expect(counts.project().measurements[0].points).toEqual([{ x: 102, y: 102 }]);
    expect(marked.vertex_snap).toBeUndefined();
  });

  it("snaps a linear kit run", async () => {
    const app = fakeApp({ doc: { lines: lShape } });
    const kit = app.ctx.catalog().kits.find((k) => kitMode(k) === "linear");
    if (!kit) throw new Error("no linear factory kit");
    const { data } = await call(app, "add_kit_run", {
      kit_id: kit.id,
      points: [
        { x: 98, y: 102 },
        { x: 302, y: 98 },
        { x: 250, y: 180 },
      ],
    });
    expect(app.project().measurements[0].points).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
      { x: 250, y: 180 },
    ]);
    expect(data.vertex_snap).toMatchObject({ vertices_on_drawn_line: 2, kept: ["points[2]"] });
  });

  it("traces a drawn line from a point on it", async () => {
    const app = fakeApp({ doc: { lines: lShape } });
    await call(app, "set_scale", { ratio: 50 });
    const { data } = await call(app, "trace_line", { point: { x: 200, y: 103 } });
    expect(data).toMatchObject({
      points: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
        { x: 300, y: 250 },
      ],
      ends: ["end", "end"],
      length_page_points: 350,
      unit: "m",
    });
    // 350 pt at 1:50 is 6.174 m
    expect(data.length).toBeCloseTo(6.174, 3);
    expect(app.commits).toBe(1);

    expect(await failure(app, "trace_line", { point: { x: 200, y: 140 } })).toMatch(
      /No drawn line passes within 6/,
    );
    expect(await failure(fakeApp(), "trace_line", { point: { x: 200, y: 100 } })).toMatch(
      /no vector lines/,
    );
  });
});

describe("runs when the takeoff changes while the lines are read", () => {
  const given = [
    { x: 103, y: 97 },
    { x: 296, y: 104 },
  ];

  it("marks nothing when its line was removed meanwhile", async () => {
    let during: (() => void) | undefined;
    const app = fakeApp({
      doc: { lines: [[100, 100, 300, 100]], whileReadingLines: () => during?.() },
    });
    const { item_id: itemId } = (
      await call(app, "create_item", {
        name: "Tubo de cobre",
        kind: "linear",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    during = () => app.ctx.commit((p) => ({ ...p, items: p.items.filter((i) => i.id !== itemId) }));
    expect(await failure(app, "add_markings", { item_id: itemId, paths: [given] })).toMatch(
      /removed or changed while this call was running/,
    );
    expect(app.project().measurements).toHaveLength(0);
  });

  it("marks nothing when its location was removed meanwhile", async () => {
    let during: (() => void) | undefined;
    const app = fakeApp({
      doc: { lines: [[100, 100, 300, 100]], whileReadingLines: () => during?.() },
    });
    const { location_id: locationId } = (
      await call(app, "create_location", { name: "Sala 1", polygon: square(50, 50, 400) })
    ).data;
    const { item_id: itemId } = (
      await call(app, "create_item", {
        name: "Tubo de cobre",
        kind: "linear",
        discipline: "Exaustão",
        why_not_catalog: "teste",
      })
    ).data;
    during = () =>
      app.ctx.commit((p) => ({
        ...p,
        locations: p.locations.filter((l) => l.id !== locationId),
        zones: p.zones.filter((z) => z.locationId !== locationId),
      }));
    expect(
      await failure(app, "add_markings", {
        item_id: itemId,
        paths: [given],
        location_id: locationId,
      }),
    ).toMatch(/was removed from the takeoff while this call was running/);
    expect(app.project().measurements).toHaveLength(0);
  });
});
