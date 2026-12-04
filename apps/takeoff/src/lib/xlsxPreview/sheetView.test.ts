import { describe, expect, it } from "vitest";
import { createBudgetWorkbook } from "../xlsxBudgetWriter";
import type { SheetExport } from "../xlsxExport";
import { type CellView, columnPx, GRIDLINE, type SheetView, workbookView } from "./sheetView";

const payload: SheetExport = {
  title: "Planilha Orçamentária - RLP ENGENHARIA e INSTALAÇÕES LTDA.",
  system: "Obra",
  client: "Cliente Exemplo",
  site: "Edifício Exemplo",
  proposalNumber: "2026-001",
  estimator: "Orçamentista",
  currency: "BRL",
  date: "04/12/2026",
  extrasPct: 9,
  bdi: 1.42,
  resumo: true,
  sheets: [
    {
      system: "Pressurização",
      bdi: 1.42,
      extrasPct: 9,
      bdiLayout: "column",
      footer: [],
      sections: [
        {
          name: "Equipamentos",
          rows: [
            { name: "Ventilador", unit: "pç", qty: 1, materialPrice: 18750, laborPrice: 2200 },
          ],
        },
        {
          name: "Acessórios",
          rows: [{ name: "Damper", unit: "pç", qty: 4, materialPrice: 2350, laborPrice: 310 }],
        },
      ],
    },
  ],
};

function cell(sheet: SheetView, address: string): CellView {
  for (const row of sheet.rows) {
    const hit = row.cells.find((c) => c.address === address);
    if (hit) return hit;
  }
  throw new Error(`${address} is not drawn`);
}

describe("preview of the budget workbook", () => {
  const [resumo, sys] = workbookView(createBudgetWorkbook(payload));

  it("has the workbook's tabs, widths and frozen header", () => {
    expect([resumo.name, sys.name]).toEqual(["Resumo", "Pressurização"]);
    expect(sys.columns).toHaveLength(10);
    expect(sys.columns[1]).toBe(columnPx(92.7));
    expect(sys.frozenRows).toBe(9);
  });

  it("shows the evaluated totals in the workbook's formats, with their formulas", () => {
    // item 1.1: 18750 + 2200 a unit; item 2.1: 4 × (2350 + 310)
    expect(cell(sys, "J12").text.trim()).toBe("20.950,00");
    expect(cell(sys, "J12").input).toBe("=ARRED(G12*D12;2)");
    expect(cell(sys, "J16").text.trim()).toBe("10.640,00");
    expect(cell(sys, "J17").input).toBe("=SOMA(J16:J16)");
    // Diversos = 9% of the items (31.590,00) over 3; Transportes and Supervisão repeat it
    expect(cell(sys, "E19").text).toBe("947,70");
    expect(cell(sys, "F20").text).toBe("947,70");
    // TOTAL GERAL = 31.590,00 + 3 × 947,70, and the chosen BDI line: ROUND(34.433,10 × 1,42)
    expect(cell(sys, "A23").text).toBe("TOTAL GERAL");
    expect(cell(sys, "J23").text.trim()).toBe("34.433,10");
    expect(cell(sys, "H25").text).toBe("142%");
    expect(cell(sys, "H25").fill).toBe("#ffff00");
    expect(cell(sys, "J25").prefix?.trim()).toBe("R$");
    expect(cell(sys, "J25").text.trim()).toBe("48.895,00");
  });

  it("draws merges as spans and the frame's borders", () => {
    const title = cell(sys, "A1");
    expect(title.colSpan).toBe(8);
    expect(title.text).toContain("Planilha Orçamentária");
    expect(title.bold).toBe(true);
    expect(title.fontSize).toBe(16);
    expect(sys.rows[0].cells.map((c) => c.address)).toEqual(["A1", "I1"]);
    const header = cell(sys, "A8");
    expect(header.rowSpan).toBe(2);
    expect(header.fill).toBe("#f2f2f2");
    // the medium bar left of H, between UNITÁRIO and TOTAL, on an item row
    expect(cell(sys, "G12").right).toMatchObject({ width: 2, style: "solid" });
    expect(cell(sys, "B12").right).toMatchObject({ width: 1, style: "solid" });
  });

  it("lets the header lines run over the empty cells to their right", () => {
    const client = cell(sys, "A4");
    expect(client.text).toBe("Cliente: Cliente Exemplo");
    expect(client.spill).toBeGreaterThan(client.width);
    expect(client.right).toBeNull();
    // a cell whose neighbour has text keeps its gridline and does not spill
    expect(cell(sys, "B12").spill).toBe(0);
    // where no border is set, the gridline is drawn
    expect(cell(sys, "B27").right).toBe(GRIDLINE);
  });

  it("keeps Resumo's amounts blank, as the export writes them", () => {
    expect(cell(resumo, "B12").text).toBe("Pressurização");
    expect(cell(resumo, "H12").text).toBe("1,42");
    expect(cell(resumo, "J12").text.trim()).toBe("-");
  });
});
