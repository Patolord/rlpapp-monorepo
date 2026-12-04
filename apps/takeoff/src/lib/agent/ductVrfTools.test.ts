import { describe, expect, it } from "vitest";
import { aiStats } from "../aiReview";
import { metricScale } from "../units";
import { withPageScale } from "./edits";
import { type FakeApp, fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";

async function call(app: FakeApp, name: string, args: Record<string, unknown> = {}) {
  const tool = AGENT_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no tool ${name}`);
  const result = await tool.run(args, app.ctx);
  const text = result.content.find((c) => c.type === "text");
  return {
    data: text && text.type === "text" ? JSON.parse(text.text) : null,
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

describe("ductwork agent tools", () => {
  it("creates a duct network (idempotently), traces runs, computes NBR 16401 bill and syncs item price", async () => {
    const app = fakeApp();
    await call(app, "set_scale", { ratio: 50 });

    // discipline required when project has no single system
    expect(await failure(app, "create_duct_network", { name: "Dutos Exaustão" })).toMatch(
      /Pass "discipline"/,
    );

    const net = (
      await call(app, "create_duct_network", {
        name: "Rede de dutos — Exaustão",
        discipline: "Exaustão",
      })
    ).data;
    expect(net).toMatchObject({
      name: "Rede de dutos — Exaustão",
      discipline: "Exaustão",
      created: true,
    });

    // calling again with same name returns existing network
    const again = (
      await call(app, "create_duct_network", {
        name: "rede de dutos — exaustão",
        discipline: "Exaustão",
      })
    ).data;
    expect(again).toMatchObject({ network_id: net.network_id, created: false });

    // add_markings directs the agent to add_duct_runs
    expect(
      await failure(app, "add_markings", {
        item_id: net.network_id,
        paths: [
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        ],
      }),
    ).toMatch(/add_duct_runs/);

    // batch two runs: first has a < b (normalized to 50×30) and paint_rechap without rechapeado (cleared)
    const added = (
      await call(app, "add_duct_runs", {
        network_id: net.network_id,
        runs: [
          {
            points: [
              { x: 0, y: 0 },
              { x: 200, y: 0 },
            ],
            a: 30,
            b: 50,
            insulation: "L",
            flange: "P",
            rechapeado: false,
            paint_rechap: true,
            vertical: 2,
            label: "D-01",
          },
          {
            points: [
              { x: 200, y: 0 },
              { x: 400, y: 0 },
            ],
            a: 100,
            b: 40,
            insulation: "I",
            inner: "B",
            flange: "C",
            rechapeado: true,
            paint_rechap: true,
          },
        ],
      })
    ).data;

    expect(added.created).toBe(2);
    expect(added.runs[0]).toMatchObject({ section: "Duto 50×30 cm", gauge: "# 26" });
    expect(added.runs[1]).toMatchObject({ section: "Duto 100×40 cm", gauge: "# 22" });
    expect(added.runs[0].length).toBeGreaterThan(2);
    expect(aiStats(app.project()).pending).toBe(2);

    const saved = app.project().measurements;
    expect(saved[0].duct).toEqual({
      a: 50,
      b: 30,
      insulation: "L",
      inner: "S",
      flange: "P",
      rechapeado: false,
      paintRechap: false,
    });
    expect(saved[0].vertical).toBe(2);
    expect(saved[0].label).toBe("D-01");
    expect(saved[1].duct?.paintRechap).toBe(true);

    // synced item in project carries non-zero computed material & labour
    const netItem = app.project().items.find((i) => i.id === net.network_id);
    expect(netItem?.materialPrice).toBeGreaterThan(0);
    expect(netItem?.laborPrice).toBeGreaterThan(0);

    // list_markings exposes duct metadata
    const listed = (await call(app, "list_markings", { page: 1 })).data;
    expect(listed.measurements[0]).toMatchObject({
      label: "D-01",
      vertical: 2,
      duct: { a: 50, b: 30, insulation: "L" },
    });

    // get_duct_summary returns settings, runs and bill
    const summary = (await call(app, "get_duct_summary")).data;
    expect(summary.settings.norma).toBe(2);
    expect(summary.networks).toHaveLength(1);
    expect(summary.networks[0]).toMatchObject({
      id: net.network_id,
      run_count: 2,
      material_total: netItem?.materialPrice,
      labor_total: netItem?.laborPrice,
    });
    expect(summary.networks[0].bill_rows.length).toBeGreaterThan(0);
  });

  it("updates duct runs (partial patch + move network) and updates NBR 16401 settings without touching labour", async () => {
    const app = fakeApp({
      project: {
        system: "Pressurização de Escadas",
        duct: {
          norma: 2,
          insulThickness: 25,
          flangeSpacing: 1,
          rechapThickness: 25,
          sheetSlackPct: null,
          insulSlackPct: 15,
          supportsPct: 30,
          laborPerKg: 24,
        },
      },
    });
    await call(app, "set_scale", { ratio: 50 });
    const netA = (await call(app, "create_duct_network", { name: "Rede A" })).data;
    const netB = (await call(app, "create_duct_network", { name: "Rede B" })).data;
    const added = (
      await call(app, "add_duct_runs", {
        network_id: netA.network_id,
        runs: [
          {
            points: [
              { x: 10, y: 10 },
              { x: 110, y: 10 },
            ],
            a: 40,
            b: 25,
            insulation: "L",
            vertical: 3,
          },
        ],
      })
    ).data;
    const runId = added.runs[0].id;

    // partial update + move to netB + clear vertical
    const upd = (
      await call(app, "update_duct_runs", {
        ids: [runId, "missing"],
        network_id: netB.network_id,
        a: 80,
        vertical: 0,
        flange: "C",
      })
    ).data;
    expect(upd).toEqual({ updated: [runId], not_found: ["missing"] });
    const m = app.project().measurements.find((x) => x.id === runId);
    expect(m?.itemId).toBe(netB.network_id);
    expect(m?.duct).toMatchObject({ a: 80, b: 25, insulation: "L", flange: "C" });
    expect(m?.vertical).toBeUndefined();

    // switch norma to 1 (ABNT) with explicit supports override; preserves laborPerKg
    const cfg = (
      await call(app, "set_duct_settings", {
        norma: 1,
        supports_pct: 35,
        sheet_slack_pct: 22,
      })
    ).data;
    expect(cfg).toMatchObject({
      norma: 1,
      norma_label: "ABNT",
      supports_pct: 35,
      sheet_slack_pct: 22,
    });
    expect(app.project().duct?.laborPerKg).toBe(24);

    // restore automatic workbook sheet slack rule via auto_sheet_slack
    const autoCfg = (await call(app, "set_duct_settings", { auto_sheet_slack: true })).data;
    expect(autoCfg.sheet_slack_pct).toBeNull();
  });

  it("refuses off-page duct runs and warns when page has no scale", async () => {
    const app = fakeApp({ project: { system: "Exaustão" } });
    const net = (await call(app, "create_duct_network")).data;
    expect(
      await failure(app, "add_duct_runs", {
        network_id: net.network_id,
        runs: [
          {
            points: [
              { x: 0, y: 0 },
              { x: 5000, y: 0 },
            ],
            a: 40,
            b: 25,
          },
        ],
      }),
    ).toMatch(/off the page/);

    const unscaled = (
      await call(app, "add_duct_runs", {
        network_id: net.network_id,
        runs: [
          {
            points: [
              { x: 10, y: 10 },
              { x: 110, y: 10 },
            ],
            a: 40,
            b: 25,
          },
        ],
      })
    ).data;
    expect(unscaled.warning).toMatch(/no scale/);
    expect(unscaled.runs[0].length).toBeNull();
  });
});

describe("VRF agent tools", () => {
  it("lists brands, creates a VRF system, connects main/trunk/branch runs into a complete tree and derives HP & Y-kits", async () => {
    const app = fakeApp();
    await call(app, "set_scale", { ratio: 50 });

    const before = (await call(app, "get_vrf_summary")).data;
    expect(before.brands.length).toBeGreaterThan(0);
    const firstBrand = before.brands[0];

    // discipline required when project has no single system
    expect(await failure(app, "create_vrf_system", { hp: 12 })).toMatch(/Pass "discipline"/);

    // unknown brand lists available options
    expect(
      await failure(app, "create_vrf_system", {
        hp: 12,
        brand: "Marca Inexistente",
        discipline: "AC Áreas Comuns",
      }),
    ).toMatch(/Unknown VRF brand/);

    const sys = (
      await call(app, "create_vrf_system", {
        name: "VRF 01 — Térreo",
        brand: firstBrand.name,
        hp: 12,
        count: 2,
        discipline: "AC Áreas Comuns",
      })
    ).data;
    expect(sys).toMatchObject({
      name: "VRF 01 — Térreo",
      brand_id: firstBrand.id,
      hp: 12,
      count: 2,
      discipline: "AC Áreas Comuns",
      created: true,
    });

    // get_takeoff exposes vrf metadata
    const takeoff = (await call(app, "get_takeoff")).data;
    expect(takeoff.items[0]).toMatchObject({
      managed_by_app: "vrf",
      vrf: { brand: firstBrand.id, hp: 12, systems: 2 },
    });

    // add_markings directs the agent to add_vrf_runs
    expect(
      await failure(app, "add_markings", {
        item_id: sys.system_id,
        paths: [
          [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
        ],
      }),
    ).toMatch(/add_vrf_runs/);

    // branch requires hp > 0
    expect(
      await failure(app, "add_vrf_runs", {
        system_id: sys.system_id,
        runs: [
          {
            role: "branch",
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
            ],
          },
        ],
      }),
    ).toMatch(/hp.*> 0/);

    // trace a connected VRF tree sharing exact endpoints:
    // main (0,100)->(100,100) -> Y-kit at (100,100):
    //   branch1 (100,100)->(100,200) [4 HP]
    //   trunk   (100,100)->(200,100) [hp omitted -> derived as 4+4 = 8 HP from downstream branches!]
    //     -> Y-kit at (200,100):
    //       branch2 (200,100)->(200,200) [4 HP]
    //       branch3 (200,100)->(300,100) [4 HP]
    const added = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        runs: [
          {
            role: "main",
            points: [
              { x: 0, y: 100 },
              { x: 100, y: 100 },
            ],
            curves: 2,
            vertical: 3,
          },
          {
            role: "branch",
            points: [
              { x: 100, y: 100 },
              { x: 100, y: 200 },
            ],
            hp: 4,
            curves: 1,
            label: "EV-01",
          },
          {
            role: "trunk",
            points: [
              { x: 100, y: 100 },
              { x: 200, y: 100 },
            ],
            curves: 0,
          },
          {
            role: "branch",
            points: [
              { x: 200, y: 100 },
              { x: 200, y: 200 },
            ],
            hp: 4,
            label: "EV-02",
          },
          {
            role: "branch",
            points: [
              { x: 200, y: 100 },
              { x: 300, y: 100 },
            ],
            hp: 4,
            label: "EV-03",
          },
        ],
      })
    ).data;

    expect(added.created).toBe(5);
    expect(added.tree_has_root).toBe(true);
    expect(added.ykits_from_tree).toBe(true);
    expect(added.loose_runs).toEqual([]);
    // trunk (index 2) derived its downstream HP = 4 + 4 = 8 HP automatically!
    expect(added.runs[2]).toMatchObject({ role: "trunk", hp: 8, derived_hp: true });
    expect(added.runs[0]).toMatchObject({ role: "main", hp: 12 });
    expect(aiStats(app.project()).pending).toBe(5);

    const summary = (await call(app, "get_vrf_summary")).data;
    expect(summary.systems).toHaveLength(1);
    expect(summary.systems[0]).toMatchObject({
      evaporators: 3,
      tree_has_root: true,
      ykits_from_tree: true,
      loose_runs: [],
    });
    expect(summary.systems[0].ykits.length).toBeGreaterThan(0);
    expect(summary.systems[0].material_total).toBeGreaterThan(0);
    expect(summary.systems[0].labor_total).toBeGreaterThan(0);

    // list_markings exposes vrf spec
    const listed = (await call(app, "list_markings", { page: 1 })).data;
    expect(listed.measurements[1]).toMatchObject({
      label: "EV-01",
      vrf: { role: "branch", hp: 4, curves: 1 },
    });
  });

  it("links cross-page/disconnected VRF runs via parent, updates system/runs and updates settings without touching labour", async () => {
    const app = fakeApp({
      project: {
        system: "AC Áreas Comuns",
        vrfSettings: { slackPct: 10, elbowsFrom: "3/8", insulationMm: 13, laborPerEvap: 450 },
      },
      doc: {
        sizes: [
          { w: 1000, h: 800 },
          { w: 1000, h: 800 },
        ],
      },
    });
    await call(app, "set_scale", { ratio: 50, all_pages: true });

    const sys = (await call(app, "create_vrf_system", { name: "VRF Torre", hp: 10 })).data;
    const main = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        page: 1,
        runs: [
          {
            role: "main",
            points: [
              { x: 50, y: 50 },
              { x: 150, y: 50 },
            ],
          },
        ],
      })
    ).data;
    const mainId = main.runs[0].id;

    // add a branch on page 2 linked via parent to mainId
    const branch = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        page: 2,
        runs: [
          {
            role: "branch",
            points: [
              { x: 300, y: 300 },
              { x: 400, y: 300 },
            ],
            hp: 3,
            parent: mainId,
          },
        ],
      })
    ).data;
    expect(branch.loose_runs).toEqual([]);
    const branchId = branch.runs[0].id;

    // self-parent is rejected
    expect(await failure(app, "update_vrf_runs", { ids: [branchId], parent: branchId })).toMatch(
      /own parent/,
    );

    // update run hp/curves and clear parent via ""
    const updRun = (
      await call(app, "update_vrf_runs", {
        ids: [branchId],
        hp: 4,
        curves: 3,
        parent: "",
      })
    ).data;
    expect(updRun).toEqual({ updated: [branchId] });
    const updatedM = app.project().measurements.find((m) => m.id === branchId);
    expect(updatedM?.vrf).toEqual({ role: "branch", hp: 4, curves: 3 });

    // update VRF system hp, count and name
    const updSys = (
      await call(app, "update_vrf_system", {
        system_id: sys.system_id,
        name: "VRF Torre A",
        hp: 16,
        count: 3,
      })
    ).data;
    expect(updSys).toMatchObject({ name: "VRF Torre A", hp: 16, count: 3 });

    // update VRF settings without touching laborPerEvap
    const cfg = (
      await call(app, "set_vrf_settings", {
        slack_pct: 15,
        elbows_from: "1/2",
        insulation_mm: 19,
      })
    ).data;
    expect(cfg).toEqual({ slack_pct: 15, elbows_from: "1/2", insulation_mm: 19 });
    expect(app.project().vrfSettings?.laborPerEvap).toBe(450);
  });

  it("satisfies review_takeoff equipment_without_run when a VRF or duct run connects nearby equipment", async () => {
    const app = fakeApp({ project: { system: "AC Áreas Comuns" } });
    await call(app, "set_scale", { ratio: 50 });

    const evap = (
      await call(app, "create_item", {
        name: "Evaporadora VRF Cassete 4 vias 4 HP",
        kind: "count",
        discipline: "AC Áreas Comuns",
        why_not_catalog: "Equipamento VRF do quadro",
      })
    ).data;
    await call(app, "add_markings", { item_id: evap.item_id, points: [{ x: 200, y: 200 }] });

    const beforeGaps = (await call(app, "review_takeoff")).data.gaps;
    expect(beforeGaps.some((g: { kind: string }) => g.kind === "equipment_without_run")).toBe(true);

    const sys = (await call(app, "create_vrf_system", { hp: 8 })).data;
    await call(app, "add_vrf_runs", {
      system_id: sys.system_id,
      runs: [
        {
          role: "branch",
          points: [
            { x: 100, y: 200 },
            { x: 200, y: 200 },
          ],
          hp: 4,
        },
      ],
    });

    const afterGaps = (await call(app, "review_takeoff")).data.gaps;
    expect(afterGaps.some((g: { kind: string }) => g.kind === "equipment_without_run")).toBe(false);
  });

  it("supports explicit location_id attribution on duct and VRF runs", async () => {
    const app = fakeApp({
      project: {
        system: "AC Áreas Comuns",
        locations: [
          { id: "hall", name: "Hall Corredor", color: "#fb923c" },
          { id: "apt", name: "Apartamento", color: "#38bdf8" },
        ],
        zones: [
          {
            id: "z-hall",
            locationId: "hall",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 0, y: 0 },
              { x: 200, y: 0 },
              { x: 200, y: 200 },
              { x: 0, y: 200 },
            ],
          },
          {
            id: "z-apt",
            locationId: "apt",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 250, y: 0 },
              { x: 450, y: 0 },
              { x: 450, y: 200 },
              { x: 250, y: 200 },
            ],
          },
        ],
      },
    });
    await call(app, "set_scale", { ratio: 50 });

    const net = (await call(app, "create_duct_network", { name: "Dutos Insuflamento" })).data;
    const ductAdded = (
      await call(app, "add_duct_runs", {
        network_id: net.network_id,
        runs: [
          {
            points: [
              { x: 20, y: 50 },
              { x: 120, y: 50 },
            ],
            a: 40,
            b: 25,
            location_id: "apt",
          },
        ],
      })
    ).data;
    const ductSummary = (await call(app, "get_duct_summary")).data;
    expect(ductSummary.networks[0].runs[0]).toMatchObject({
      id: ductAdded.runs[0].id,
      location_id: "apt",
      location: "Apartamento",
      location_override: true,
    });

    await call(app, "update_duct_runs", { ids: [ductAdded.runs[0].id], location_id: null });
    expect((await call(app, "get_duct_summary")).data.networks[0].runs[0]).toMatchObject({
      location_id: "hall",
      location: "Hall Corredor",
    });

    const sys = (await call(app, "create_vrf_system", { hp: 8 })).data;
    const vrfAdded = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        runs: [
          {
            role: "branch",
            hp: 2,
            points: [
              { x: 20, y: 100 },
              { x: 120, y: 100 },
            ],
            location_id: "apt",
          },
        ],
      })
    ).data;
    const vrfSummary = (await call(app, "get_vrf_summary")).data;
    expect(vrfSummary.systems[0].runs[0]).toMatchObject({
      id: vrfAdded.runs[0].id,
      location_id: "apt",
      location: "Apartamento",
      location_override: true,
    });

    await call(app, "update_vrf_runs", { ids: [vrfAdded.runs[0].id], location_id: "" });
    expect((await call(app, "get_vrf_summary")).data.systems[0].runs[0]).toMatchObject({
      location_id: null,
      location: null,
      location_override: true,
    });

    // Manual / accepted duct and VRF runs must stage location changes as review proposals
    app.ctx.commit((p) => ({
      ...p,
      measurements: p.measurements.map((m) => ({ ...m, ai: "accepted" as const })),
    }));

    const ductProposal = (
      await call(app, "update_duct_runs", {
        ids: [ductAdded.runs[0].id],
        location_id: "apt",
        reason: "Duto atende o apartamento",
      })
    ).data;
    expect(ductProposal).toMatchObject({
      status: "pending_approval",
      pending_markings: [ductAdded.runs[0].id],
      updated: [],
    });
    expect((await call(app, "get_duct_summary")).data.networks[0].runs[0]).toMatchObject({
      location_id: "hall",
      location: "Hall Corredor",
    });

    const vrfProposal = (
      await call(app, "update_vrf_runs", {
        ids: [vrfAdded.runs[0].id],
        location_id: "apt",
        reason: "Linha VRF atende o apartamento",
      })
    ).data;
    expect(vrfProposal).toMatchObject({
      status: "pending_approval",
      pending_markings: [vrfAdded.runs[0].id],
      updated: [],
    });
    expect((await call(app, "get_vrf_summary")).data.systems[0].runs[0]).toMatchObject({
      location_id: null,
      location: null,
    });
    expect(app.project().aiProposals?.length).toBe(2);
  });
});

describe("duct and VRF runs on the drawing's lines", () => {
  // at 1:50 a 40 cm side is drawn 22.68 pt wide
  const side40 = (0.4 * 1000 * 72) / 50 / 25.4;

  it("centres each duct leg between the duct's two drawn sides", async () => {
    const app = fakeApp({
      doc: {
        lines: [
          [0, 100, 600, 100],
          [0, 100 + side40, 600, 100 + side40],
        ],
      },
    });
    await call(app, "set_scale", { ratio: 50 });
    const net = (
      await call(app, "create_duct_network", { name: "Rede de dutos", discipline: "Exaustão" })
    ).data;
    const { data } = await call(app, "add_duct_runs", {
      network_id: net.network_id,
      runs: [
        {
          points: [
            { x: 10, y: 104 },
            { x: 500, y: 104 },
          ],
          // the plan shows side 40 even though a is the smaller one here
          a: 25,
          b: 40,
        },
        {
          points: [
            { x: 10, y: 400 },
            { x: 200, y: 400 },
          ],
          a: 40,
          b: 25,
        },
      ],
    });
    const [centred, alone] = app.project().measurements;
    expect(centred.points[0].x).toBeCloseTo(10);
    expect(centred.points[0].y).toBeCloseTo(100 + side40 / 2);
    expect(centred.points[1].y).toBeCloseTo(100 + side40 / 2);
    expect(alone.points).toEqual([
      { x: 10, y: 400 },
      { x: 200, y: 400 },
    ]);
    expect(data.centring).toMatchObject({
      legs_on_drawn_line: 1,
      legs_kept_as_given: 1,
      kept: ["runs[1] leg 1"],
    });
  });

  it("leaves duct runs as given on a page with no scale", async () => {
    const app = fakeApp({ doc: { lines: [[0, 100, 600, 100]] } });
    const net = (
      await call(app, "create_duct_network", { name: "Rede de dutos", discipline: "Exaustão" })
    ).data;
    const points = [
      { x: 10, y: 104 },
      { x: 500, y: 104 },
    ];
    const { data } = await call(app, "add_duct_runs", {
      network_id: net.network_id,
      runs: [{ points, a: 40, b: 25 }],
    });
    expect(app.project().measurements[0].points).toEqual(points);
    expect(data.centring).toMatch(/no scale/);
  });

  it("puts VRF runs on the drawn line, joined at their shared end", async () => {
    const app = fakeApp({
      project: { system: "AC Áreas Comuns" },
      doc: {
        lines: [
          [100, 100, 300, 100],
          [300, 100, 300, 250],
        ],
      },
    });
    await call(app, "set_scale", { ratio: 50 });
    const sys = (await call(app, "create_vrf_system", { name: "VRF Torre", hp: 10 })).data;
    const { data } = await call(app, "add_vrf_runs", {
      system_id: sys.system_id,
      runs: [
        {
          role: "main",
          points: [
            { x: 102, y: 103 },
            { x: 297, y: 98 },
          ],
        },
        {
          role: "branch",
          hp: 4,
          points: [
            { x: 303, y: 102 },
            { x: 302, y: 247 },
            { x: 450, y: 247 },
          ],
        },
      ],
    });
    const [main, branch] = app.project().measurements;
    expect(main.points).toEqual([
      { x: 100, y: 100 },
      { x: 300, y: 100 },
    ]);
    expect(branch.points).toEqual([
      { x: 300, y: 100 },
      { x: 300, y: 250 },
      { x: 450, y: 247 },
    ]);
    expect(data).toMatchObject({ tree_has_root: true, loose_runs: [] });
    expect(data.vertex_snap).toMatchObject({
      vertices_on_drawn_line: 4,
      kept: ["runs[1].points[2]"],
    });
  });

  it("keeps a new VRF run joined to a run already on the page", async () => {
    const app = fakeApp({
      project: { system: "AC Áreas Comuns" },
      doc: { lines: [[100, 100, 300, 100]] },
    });
    const sys = (await call(app, "create_vrf_system", { name: "VRF Torre", hp: 10 })).data;
    await call(app, "add_vrf_runs", {
      system_id: sys.system_id,
      snap: false,
      runs: [
        {
          role: "main",
          points: [
            { x: 20, y: 300 },
            { x: 104, y: 104 },
          ],
        },
      ],
    });
    // the end given near the existing run's end goes onto it, not onto the drawn line's end
    await call(app, "add_vrf_runs", {
      system_id: sys.system_id,
      runs: [
        {
          role: "branch",
          hp: 4,
          points: [
            { x: 101, y: 101 },
            { x: 298, y: 101 },
          ],
        },
      ],
    });
    expect(app.project().measurements[1].points).toEqual([
      { x: 104, y: 104 },
      { x: 300, y: 100 },
    ]);
  });
});

describe("duct and VRF runs when the takeoff changes while the lines are read", () => {
  it("centres a duct with the scale the takeoff has when the runs are saved", async () => {
    const side40 = (0.4 * 1000 * 72) / 50 / 25.4;
    let during: (() => void) | undefined;
    const app = fakeApp({
      doc: {
        lines: [
          [0, 100, 600, 100],
          [0, 100 + side40, 600, 100 + side40],
        ],
        whileReadingLines: () => during?.(),
      },
    });
    const net = (
      await call(app, "create_duct_network", { name: "Rede de dutos", discipline: "Exaustão" })
    ).data;
    // the page had no scale when the call started; the user sets 1:50 meanwhile
    during = () =>
      app.ctx.commit((p) => withPageScale(p, { drawingId: "d1", page: 0 }, metricScale(50), 1));
    const { data } = await call(app, "add_duct_runs", {
      network_id: net.network_id,
      runs: [
        {
          points: [
            { x: 10, y: 104 },
            { x: 500, y: 104 },
          ],
          a: 40,
          b: 25,
        },
      ],
    });
    expect(app.project().measurements[0].points[0].y).toBeCloseTo(100 + side40 / 2);
    expect(data.centring).toMatchObject({ legs_on_drawn_line: 1 });
  });

  it("joins a VRF run to where another run's end is now, and says which end it joined", async () => {
    let during: (() => void) | undefined;
    const app = fakeApp({
      project: { system: "AC Áreas Comuns" },
      doc: { lines: [[100, 100, 300, 100]], whileReadingLines: () => during?.() },
    });
    const sys = (await call(app, "create_vrf_system", { name: "VRF Torre", hp: 10 })).data;
    const main = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        snap: false,
        runs: [
          {
            role: "main",
            points: [
              { x: 20, y: 300 },
              { x: 104, y: 104 },
            ],
          },
        ],
      })
    ).data.runs[0].id as string;
    // the user drags that end from (104,104) to (102,97) while the lines are read
    during = () =>
      app.ctx.commit((p) => ({
        ...p,
        measurements: p.measurements.map((m) =>
          m.id === main ? { ...m, points: [m.points[0], { x: 102, y: 97 }] } : m,
        ),
      }));
    const { data } = await call(app, "add_vrf_runs", {
      system_id: sys.system_id,
      runs: [
        {
          role: "branch",
          hp: 4,
          points: [
            { x: 101, y: 101 },
            { x: 298, y: 101 },
          ],
        },
      ],
    });
    expect(app.project().measurements[1].points).toEqual([
      { x: 102, y: 97 },
      { x: 300, y: 100 },
    ]);
    expect(data.vertex_snap).toMatchObject({
      vertices_on_drawn_line: 1,
      ends_joined_to_other_runs: ["runs[0].points[0]"],
    });
  });

  it("refuses VRF runs whose upstream run was removed meanwhile", async () => {
    let during: (() => void) | undefined;
    const app = fakeApp({
      project: { system: "AC Áreas Comuns" },
      doc: { lines: [[100, 100, 300, 100]], whileReadingLines: () => during?.() },
    });
    const sys = (await call(app, "create_vrf_system", { name: "VRF Torre", hp: 10 })).data;
    const main = (
      await call(app, "add_vrf_runs", {
        system_id: sys.system_id,
        runs: [
          {
            role: "main",
            points: [
              { x: 100, y: 100 },
              { x: 300, y: 100 },
            ],
          },
        ],
      })
    ).data.runs[0].id as string;
    during = () =>
      app.ctx.commit((p) => ({ ...p, measurements: p.measurements.filter((m) => m.id !== main) }));
    expect(
      await failure(app, "add_vrf_runs", {
        system_id: sys.system_id,
        runs: [
          {
            role: "trunk",
            parent: main,
            points: [
              { x: 500, y: 500 },
              { x: 600, y: 500 },
            ],
          },
        ],
      }),
    ).toMatch(/was removed while this call ran/);
    expect(app.project().measurements).toHaveLength(0);
  });
});
