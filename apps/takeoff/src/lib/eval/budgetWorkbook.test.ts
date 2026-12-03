import { describe, expect, it } from "vitest";
import { parseBudgetWorkbook, type WorkbookSheet } from "./budgetWorkbook";

const HEADER = [
  ["Planilha Orçamentária - EMPRESA"],
  ["Cliente: Fulano"],
  [],
  ["ITEM", "DESCRIÇÃO", "UNID.", "QUANT.", "UNITÁRIO", "", "", "TOTAL"],
  ["", "", "", "", "MATERIAL", "M. DE OBRA", "TOTAL", "MATERIAL", "M. DE OBRA", "TOTAL"],
];

/** A discipline tab the way the company's workbook lays it out. */
const tab = (
  name: string,
  rows: unknown[][],
  extra: Partial<WorkbookSheet> = {},
): WorkbookSheet => ({
  name,
  rows: [...HEADER, ...rows],
  ...extra,
});

const exaustao = tab("Exaustão Mec.", [
  [1, "Térreo"],
  ["1.1", "Exaustor modelo A 11", "pç", 2, 300, 50, 350, 600, 100, 700],
  ["1.2", "Dutos Flexíveis Ø125mm", "mt", 7.5, 10, 4, 14, 75, 30, 105],
  ["", "", "", "", "", "", "", "Sub-Total", "", 805],
  [2, "1º ao 14º Pavimento"],
  ["2.1", "Exaustor modelo A 11", "pç", 28, 300, 50],
  ["2.2", "Colarinho Ø100mm S/ Reg.", "pç", 0],
  [3, "Diversos"],
  ["3.1", "Diversos", "vb", 1, 500, 0],
  [4, "Mão de Obra de instalação"],
  ["4.1", "Mão de Obra", "vb", 1, 0, 900],
  ["", "TOTAL GERAL", "", "", "", "", "", "", "", 9999],
  // the BDI table under the total is no takeoff
  ["", "Exaustor fantasma", "pç", 5],
]);

describe("parseBudgetWorkbook", () => {
  it("reads the sections and lines of a tab and leaves the money rows out", () => {
    const { tabs } = parseBudgetWorkbook([exaustao]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0].name).toBe("Exaustão Mec.");
    expect(tabs[0].sections.map((s) => s.name)).toEqual(["Térreo", "1º ao 14º Pavimento"]);
    expect(tabs[0].sections[0].rows).toEqual([
      { description: "Exaustor modelo A 11", unit: "pc", qty: 2, material: 300, labor: 50 },
      { description: "Dutos Flexíveis Ø125mm", unit: "mt", qty: 7.5, material: 10, labor: 4 },
    ]);
    // a line with no quantity is not a line, and nothing after TOTAL GERAL is read
    expect(tabs[0].sections[1].rows.map((r) => r.description)).toEqual(["Exaustor modelo A 11"]);
  });

  it("keeps lines that come before any section title", () => {
    const { tabs } = parseBudgetWorkbook([tab("Detecção", [["1.1", "Acionador Manual", "pç", 3]])]);
    expect(tabs[0].sections).toEqual([
      { name: "", rows: [{ description: "Acionador Manual", unit: "pc", qty: 3 }] },
    ]);
  });

  it("reads a tab whose ITEM header someone typed over", () => {
    const rows = [
      ["Planilha Orçamentária - EMPRESA"],
      ["]", "DESCRIÇÃO", "UNID.", "QUANT.", "UNITÁRIO"],
      ["]", "DESCRIÇÃO", "UNID.", "QUANT.", "MATERIAL", "M. DE OBRA"],
      [1, "Térreo"],
      ["1.1", "Exaustor modelo A 11", "pç", 24, 150, 120],
    ];
    const { tabs, left } = parseBudgetWorkbook([{ name: "Exaustão Mec.", rows }]);
    expect(left).toEqual([]);
    expect(tabs[0].sections).toEqual([
      {
        name: "Térreo",
        rows: [
          { description: "Exaustor modelo A 11", unit: "pc", qty: 24, material: 150, labor: 120 },
        ],
      },
    ]);
    // a sheet of something else is still left out
    const other = [["Nome", "Descrição", "Quantidade"]];
    expect(parseBudgetWorkbook([{ name: "Planilha1", rows: other }]).left).toEqual([
      { sheet: "Planilha1", why: "no header" },
    ]);
  });

  it("scores only the tabs the proposal's summary adds up", () => {
    const resumo: WorkbookSheet = {
      name: "Resumo",
      rows: [...HEADER, ["1.1", "Exaustão Mecânica", "pç", 1, 100, 50]],
      refs: ["Exaustão Mec."],
    };
    const ref = parseBudgetWorkbook([
      resumo,
      exaustao,
      tab("Exaustão Mec. (2)", [["1.1", "Exaustor modelo B", "pç", 4]]),
      tab("Chapéu Chinês", [["1.1", "Chapéu", "pç", 294]], { hidden: true }),
      { name: "Planilha1", rows: [["qualquer coisa"]] },
      tab("Infra AC", [[1, "Térreo"]]),
    ]);
    expect(ref.tabs.map((t) => [t.name, t.inSummary])).toEqual([
      ["Exaustão Mec.", true],
      ["Exaustão Mec. (2)", false],
    ]);
    expect(ref.left).toEqual([
      { sheet: "Resumo", why: "resumo" },
      { sheet: "Chapéu Chinês", why: "hidden" },
      { sheet: "Planilha1", why: "no header" },
      { sheet: "Infra AC", why: "no lines" },
    ]);
  });

  it("takes every tab as part of the proposal when there is no summary to say", () => {
    const { tabs } = parseBudgetWorkbook([exaustao]);
    expect(tabs[0].inSummary).toBe(true);
  });
});
