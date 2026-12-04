import { DEFAULT_DUCT_SPEC } from "@rlpapp/shared/engenharia/ducts";
import { describe, expect, it } from "vitest";
import { emptyProject, type Item, type Measurement, type Project } from "../types";
import { metricScale } from "../units";
import { brandOf, DEFAULT_VRF_SETTINGS, LABOR_ROW, SEED_BRANDS, vrfBill } from "../vrf";
import { vrfRunsBySystem } from "../vrfItems";
import { candidateLines, compareBudget } from "./budgetCompare";
import { formatBudgetReport, formatDuctsReport } from "./budgetReport";
import type { BudgetReference, WorkbookSheet } from "./budgetWorkbook";
import { compareDucts, parseDuctWorkbook } from "./ductReference";

const row = (description: string, unit: string, qty: number, material = 0, labor = 0) => ({
  description,
  unit,
  qty,
  material,
  labor,
});

/** What an estimator budgeted: two tabs of the proposal and an alternative beside them. */
const reference: BudgetReference = {
  tabs: [
    {
      name: "Exaustão Mec.",
      inSummary: true,
      sections: [
        {
          name: "Térreo",
          rows: [
            row("Exaustor FABRICANTE modelo SONORA 11", "pc", 2, 300, 10),
            row("Colarinho Ø100mm S/ Reg.", "pc", 2, 20, 5),
            row("Dutos Flexíveis Ø125mm", "mt", 4, 10, 5),
          ],
        },
        {
          name: "1º ao 4º Pavimento",
          rows: [
            row("Exaustor FABRICANTE modelo SONORA 11", "pc", 8, 300, 10),
            row("Dutos Flexíveis Ø125mm", "mt", 36, 10, 5),
            row("Veneziana p/ Descarga de Ar Com Tela dim. 150x150 mm", "pc", 8, 40, 10),
          ],
        },
        { name: "Elétrica", rows: [row("Rede Elétrica", "vb", 1, 0, 800)] },
      ],
    },
    {
      name: "Pressurização",
      inSummary: true,
      sections: [
        { name: "Equipamentos", rows: [row("Ventilador CLD-630 - 12,5 cv", "pc", 1, 17000, 500)] },
        { name: "Rede de Dutos", rows: [row("Dutos e Conexões Flangeados", "cj", 1, 9000, 9000)] },
      ],
    },
    {
      name: "Exaustão Mec. (2)",
      inSummary: false,
      sections: [{ name: "Térreo", rows: [row("Exaustor de outra marca", "pc", 10)] }],
    },
  ],
  left: [],
};

const item = (id: string, name: string, kind: Item["kind"], extra: Partial<Item> = {}): Item => ({
  id,
  name,
  kind,
  color: "#fff",
  group: "Geral",
  materialPrice: 0,
  laborPrice: 0,
  wastePct: 0,
  ...extra,
});

const marks = (itemId: string, n: number): Measurement[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${itemId}-${i}`,
    itemId,
    drawingId: "d1",
    page: 0,
    points: [{ x: 10 * i, y: 10 }],
  }));

/** An agent's takeoff of the same job: named from the catalog, one fan short, one line split. */
function candidate(): Project {
  return {
    ...emptyProject(),
    system: "Exaustão",
    drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [{ scale: metricScale(50) }] }],
    activeDrawingId: "d1",
    items: [
      item("ve1", "Exaustor — Fabricante SONORA 11 (VE-01)", "count"),
      item("ve2", "Exaustor — Fabricante SONORA 11 (VE-02)", "count"),
      item("col", "Colarinho sem Registro — Ø100mm", "count", { system: "Insuflamento" }),
      item("flex", "Duto Flexível — Ø125mm", "linear", { manualQty: 30 }),
      item("grelha", "Grelha de Porta — 400x200mm", "count"),
      item("rede", "Rede de dutos", "linear", {
        unit: "cj",
        manualQty: 1,
        derived: "duct",
        system: "Pressurização",
      }),
    ],
    measurements: [
      ...marks("ve1", 5),
      ...marks("ve2", 4),
      ...marks("col", 2),
      ...marks("grelha", 3),
      {
        id: "run1",
        itemId: "rede",
        drawingId: "d1",
        page: 0,
        points: [
          { x: 0, y: 0 },
          { x: 566.9291338582677, y: 0 },
        ],
        duct: { ...DEFAULT_DUCT_SPEC, a: 100, b: 60 },
      },
    ],
  };
}

describe("compareBudget", () => {
  const report = compareBudget(reference, candidate());

  it("adds a line up over the sections and scores only the tabs of the proposal", () => {
    expect(report.reference.tabs).toEqual(["Exaustão Mec.", "Pressurização"]);
    expect(report.reference.tabsOutside).toEqual(["Exaustão Mec. (2)"]);
    // exaustor, colarinho, flexível, veneziana, ventilador
    expect(report.reference.lines).toBe(5);
    expect(report.reference.lumps.map((l) => l.description)).toEqual(["Rede Elétrica"]);
    expect(report.reference.ductNetworks.map((l) => l.description)).toEqual([
      "Dutos e Conexões Flangeados",
    ]);
    expect(report.candidateDuctNetworks.map((l) => l.description)).toEqual(["Rede de dutos"]);
  });

  it("pairs the lines by what they are and joins a line the agent split in two", () => {
    const fan = report.matched.find((m) => m.reference.description.startsWith("Exaustor"));
    expect(fan?.reference.qty).toBe(10);
    expect(fan?.candidate.map((c) => c.description).sort()).toEqual([
      "Exaustor — Fabricante SONORA 11 (VE-01)",
      "Exaustor — Fabricante SONORA 11 (VE-02)",
    ]);
    expect(fan?.candidateQty).toBe(9);
    expect(fan?.error).toBeCloseTo(-0.1);
    expect(report.lines).toMatchObject({ matched: 3, missed: 2, extra: 1 });
    expect(report.missed.map((l) => l.description)).toEqual([
      // the dearest first
      "Ventilador CLD-630 - 12,5 cv",
      "Veneziana p/ Descarga de Ar Com Tela dim. 150x150 mm",
    ]);
    expect(report.extra.map((l) => l.description)).toEqual(["Grelha de Porta — 400x200mm"]);
  });

  it("scores the quantities by line and by what each line is worth", () => {
    // exaustor 9/10, colarinho 2/2, flexível 30/40, two lines missed
    expect(report.overall.coverage).toBeCloseTo((0.9 + 1 + 0.75) / 5);
    const worth = { fan: 10 * 310, col: 2 * 25, flex: 40 * 15, ven: 8 * 50, cld: 17500 };
    expect(report.overall.valueCoverage).toBeCloseTo(
      (worth.fan * 0.9 + worth.col + worth.flex * 0.75) /
        (worth.fan + worth.col + worth.flex + worth.ven + worth.cld),
    );
    expect(report.within).toEqual({ tolerance: 0.1, lines: 2 });
    expect(report.byClass.count).toMatchObject({ lines: 4, matched: 2 });
    expect(report.byClass.length).toMatchObject({ lines: 1, matched: 1, coverage: 0.75 });
    expect(report.byTab.map((t) => [t.tab, t.lines, t.matched])).toEqual([
      ["Exaustão Mec.", 4, 3],
      ["Pressurização", 1, 0],
    ]);
  });

  it("says how much of what was found sits under the right discipline", () => {
    // the collars went under "Insuflamento"; the fans and the flexible duct are under Exaustão
    expect(report.tabsRight).toBeCloseTo(2 / 3);
  });

  it("scores the alternatives too when asked, and takes another tolerance", () => {
    const all = compareBudget(reference, candidate(), { allTabs: true, tolerance: 0.3 });
    expect(all.reference.tabs).toHaveLength(3);
    expect(all.reference.lines).toBe(6);
    expect(all.within).toEqual({ tolerance: 0.3, lines: 3 });
  });

  it("scores an empty takeoff as nothing found, not as an error", () => {
    const empty = compareBudget(reference, emptyProject());
    expect(empty.lines).toMatchObject({ matched: 0, missed: 5, extra: 0, recall: 0 });
    expect(empty.overall.coverage).toBe(0);
    expect(empty.tabsRight).toBeNull();
  });

  it("writes the report a person reads", () => {
    const text = formatBudgetReport(report, {
      budget: "planilha.xlsx",
      candidate: "c.takeoff.json",
    });
    expect(text).toContain("**Linhas encontradas:** 3 de 5 (60%); 2 faltando, 1 a mais");
    expect(text).toContain("| Exaustão Mec. | 4 | 3 |");
    expect(text).toContain("## Faltando no takeoff (2)");
    expect(text).toContain(
      "| Dutos Flexíveis Ø125mm | 40 mt | 30 | -25% | Duto Flexível — Ø125mm |",
    );
    expect(text).toContain(
      "Redes de dutos (1 cj cada), comparadas pelos levantamentos de dutos: 1 na planilha, 1 no takeoff",
    );
    expect(text).toContain("não comparadas: Exaustão Mec. (2)");
  });
});

/** The duct workbook as the app's own export lays it out (ductSheet.ts). */
function ductWorkbook(
  runs: [number, number, number, string][],
  weights?: Record<string, number>,
): WorkbookSheet[] {
  const principal: unknown[][] = [];
  const put = (sheet: unknown[][], col: number, rowNumber: number, v: unknown) => {
    sheet[rowNumber - 1] ??= [];
    sheet[rowNumber - 1][col - 1] = v;
  };
  put(principal, 4, 8, "PRESSURIZAÇÃO");
  put(principal, 7, 12, 1);
  put(principal, 10, 12, 1234);
  put(principal, 11, 12, "kg");
  put(principal, 7, 16, 20);
  put(principal, 7, 20, 15);
  put(principal, 7, 24, 30);
  const lev: unknown[][] = [];
  put(lev, 5, 12, 25);
  put(lev, 7, 12, 1);
  put(lev, 8, 12, 25);
  runs.forEach(([a, b, length, insulation], i) => {
    const r = 13 + i;
    put(lev, 2, r, a);
    put(lev, 3, r, b);
    put(lev, 4, r, length);
    put(lev, 5, r, insulation);
    put(lev, 6, r, "S = sem isol.");
    put(lev, 7, r, "P = Powermatic");
    put(lev, 8, r, "N = não");
    put(lev, 9, r, "N = não");
  });
  // the rows the template leaves ready, with no run in them
  put(lev, 5, 13 + runs.length, "S = sem isolamento");
  const fill = (rows: unknown[][]) => Array.from(rows, (r) => Array.from(r ?? [], (v) => v ?? ""));
  const calc: unknown[][] = [];
  put(calc, 2, 2, "Chapa");
  put(calc, 3, 2, "Peso (kg/m²)");
  Object.entries(weights ?? {}).forEach(([gauge, kgm2], i) => {
    put(calc, 2, 3 + i, gauge);
    put(calc, 3, 3 + i, kgm2);
  });
  return [
    { name: "Principal", rows: fill(principal) },
    { name: "Levantamento dutos", rows: fill(lev) },
    ...(weights ? [{ name: "Calculos", rows: fill(calc) }] : []),
  ];
}

describe("a VRF set of the takeoff", () => {
  /** Two identical systems, each with a main line of 10 m and a branch of 5 m. */
  function withVrf(): Project {
    const run = (id: string, x: number, vrf: Measurement["vrf"]): Measurement => ({
      id,
      itemId: "ssc",
      drawingId: "d1",
      page: 0,
      points: [
        { x: 0, y: 0 },
        { x, y: 0 },
      ],
      vrf,
    });
    const base = candidate();
    return {
      ...base,
      items: [
        ...base.items,
        item("ssc", "VRF SSC-01 — Salão", "linear", {
          unit: "cj",
          manualQty: 2,
          derived: "vrf",
          vrf: { brand: SEED_BRANDS[0].id, hp: 8 },
          system: "Infra AC",
          materialPrice: 5000,
          laborPrice: 1000,
        }),
      ],
      measurements: [
        ...base.measurements,
        run("main", 566.9291338582677, { role: "main", hp: 0, curves: 2 }),
        run("branch", 283.46456692913387, { role: "branch", hp: 2, curves: 1 }),
      ],
    };
  }

  it("is scored by its set and by the materials of its bill, times the sets", () => {
    const project = withVrf();
    const bill = vrfBill(
      vrfRunsBySystem(project).get("ssc") ?? [],
      brandOf(SEED_BRANDS, SEED_BRANDS[0].id),
      8,
      DEFAULT_VRF_SETTINGS,
    );
    const copper = bill.rows.filter((r) => r.copper);
    expect(copper.length).toBeGreaterThan(0);

    const lines = candidateLines(project);
    expect(lines.find((l) => l.description === "VRF SSC-01 — Salão")).toMatchObject({
      unit: "cj",
      qty: 2,
      value: 12000,
    });
    for (const row of copper) {
      const line = lines.find((l) => l.description === row.name);
      // no value of its own: the set's line carries it
      expect(line).toMatchObject({ unit: "m", tabs: { "Infra AC": row.qty * 2 }, value: null });
      expect(line?.qty).toBeCloseTo(row.qty * 2);
    }
    expect(lines.some((l) => l.description === LABOR_ROW)).toBe(false);
    // the duct side is left as it was
    expect(candidateLines(project, true).map((l) => l.description)).toEqual(["Rede de dutos"]);
  });

  it("meets the copper an estimator lists line by line", () => {
    const project = withVrf();
    const first = candidateLines(project).find((l) =>
      l.description.startsWith("Tubulação de Cobre"),
    );
    if (!first) throw new Error("no copper line");
    const size = first.description.replace("Tubulação de Cobre ", "");
    const ref: BudgetReference = {
      tabs: [
        {
          name: "AC com Equip",
          inSummary: true,
          sections: [{ name: "Infra", rows: [row(`Cobre de ${size}`, "mt", first.qty, 50, 20)] }],
        },
      ],
      left: [],
    };
    const report = compareBudget(ref, project);
    expect(report.lines.matched).toBe(1);
    expect(report.matched[0].candidate.map((l) => l.description)).toEqual([first.description]);
    expect(report.matched[0].agreement).toBeCloseTo(1);
  });
});

describe("the duct takeoffs", () => {
  const ref = parseDuctWorkbook(
    ductWorkbook([
      [100, 60, 10, "P = Placa lã vidro"],
      [40, 80, 5, "S = sem isolamento"],
    ]),
  );

  it("reads the runs and parameters back the way the app writes them", () => {
    expect(ref?.system).toBe("PRESSURIZAÇÃO");
    expect(ref?.workbookKg).toBe(1234);
    expect(ref?.settings).toMatchObject({ norma: 1, sheetSlackPct: 20, supportsPct: 30 });
    expect(ref?.runs).toEqual([
      { spec: { ...DEFAULT_DUCT_SPEC, a: 100, b: 60, insulation: "P" }, length: 10 },
      // the larger side first, whichever column it was typed in
      { spec: { ...DEFAULT_DUCT_SPEC, a: 80, b: 40 }, length: 5 },
    ]);
    expect(ref?.weights).toBeNull();
    expect(parseDuctWorkbook([{ name: "Resumo", rows: [] }])).toBeNull();
  });

  it("weighs both sides with the sheet weights the workbook has", () => {
    if (!ref) throw new Error("no reference");
    const runs: [number, number, number, string][] = [[100, 60, 10, "S = sem isolamento"]];
    const plain = parseDuctWorkbook(ductWorkbook(runs));
    // a 100 cm side is # 22 by the norma: twice the weight per m², twice the kilos
    const heavy = parseDuctWorkbook(ductWorkbook(runs, { "# 24": 5.7, "#22": 13.64 }));
    if (!plain || !heavy) throw new Error("no reference");
    expect(heavy.weights).toEqual({ "# 24": 5.7, "# 22": 13.64 });
    const light = compareDucts([plain], candidate());
    const twice = compareDucts([heavy], candidate());
    expect(twice.referenceKg / light.referenceKg).toBeCloseTo(2, 1);
    expect(twice.candidateKg / light.candidateKg).toBeCloseTo(2, 1);
  });

  it("compares kilos, metres and section sizes with the takeoff's networks", () => {
    if (!ref) throw new Error("no reference");
    const ducts = compareDucts([ref], candidate());
    // the takeoff has 10 m of 100×60 and none of the 80×40
    expect(ducts.referenceM).toBe(15);
    expect(ducts.candidateM).toBeCloseTo(10);
    expect(ducts.sizesFound).toBeCloseTo(10 / 15);
    expect(ducts.sizesRight).toBeCloseTo(1);
    expect(ducts.candidateKg).toBeGreaterThan(0);
    expect(ducts.candidateKg).toBeLessThan(ducts.referenceKg);
    expect(ducts.kgError).toBeLessThan(0);
    expect(ducts.groups).toHaveLength(1);
    expect(ducts.groups[0]).toMatchObject({
      discipline: "Pressurização de Escadas",
      referenceSystems: ["PRESSURIZAÇÃO"],
      candidateNetworks: ["Rede de dutos"],
    });
    expect(ducts.sizes.map((s) => s.size)).toEqual(["100×60", "80×40"]);
    const text = formatDuctsReport(ducts);
    expect(text).toContain("**Metros achados na seção certa:** 67% dos metros das planilhas");
    expect(text).toContain("| 80×40 | 5 m | 0 m |");
    // this reading's kilos are not the 1234 the made-up workbook shows
    expect(text).toContain("Peso relido diferente do que a planilha mostra");
  });

  it("has nothing to compare when the takeoff has no duct", () => {
    if (!ref) throw new Error("no reference");
    const ducts = compareDucts([ref], emptyProject());
    expect(ducts.candidateKg).toBe(0);
    expect(ducts.kgError).toBeCloseTo(-1);
    expect(ducts.sizesFound).toBe(0);
    expect(ducts.sizesRight).toBeNull();
  });
});
