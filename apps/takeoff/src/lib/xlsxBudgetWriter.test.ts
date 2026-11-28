import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildBudgetWorkbook, sanitizeSheetName } from "./xlsxBudgetWriter";
import type { SheetExport } from "./xlsxExport";

function formulaOf(cell: ExcelJS.Cell): string | undefined {
  const v = cell.value;
  if (v && typeof v === "object" && "formula" in v) return v.formula;
  return undefined;
}

describe("xlsxBudgetWriter", () => {
  it("sanitiza nomes de aba respeitando 31 caracteres, caracteres proibidos e unicidade", () => {
    const taken: string[] = ["Resumo"];
    const first = sanitizeSheetName("Sistema: VRF / Chiller [Bloco A] *Principal*", taken);
    expect(first.length).toBeLessThanOrEqual(31);
    expect(first).not.toMatch(/[[\]:*?/\\]/);
    taken.push(first);

    const dup = sanitizeSheetName(first.toUpperCase(), taken);
    expect(dup).not.toEqual(first);
    expect(dup).toMatch(/\(2\)$/);
    expect(dup.length).toBeLessThanOrEqual(31);

    expect(sanitizeSheetName("   ", [])).toBe("Orçamento");
  });

  it("gera planilha orçamentária com Resumo, fórmulas, BDI em coluna/linha, rodapé e impressão A4", async () => {
    const payload: SheetExport = {
      title: "Planilha Orçamentária - RLP ENGENHARIA e INSTALAÇÕES LTDA.",
      system: "Sistema de Pressurização de Escadas",
      client: "S2A",
      site: "Gavea",
      proposalNumber: "2026-014",
      estimator: "Eng. Ana",
      currency: "BRL",
      date: "28/11/2026",
      extrasPct: 9,
      bdi: 1.4,
      resumo: true,
      sheets: [
        {
          system: "Pressurização",
          bdi: 1.4,
          extrasPct: 9,
          bdiLayout: "column",
          footer: [
            { kind: "points", label: "Pontos", value: 12 },
            { kind: "perPoint", label: "Custo por ponto" },
            { kind: "factor", label: "Fator material", base: "material", factor: 1.15 },
          ],
          sections: [
            {
              name: "1º Pavimento",
              rows: [
                {
                  name: "Duto galvanizado",
                  unit: "kg",
                  qty: 120,
                  materialPrice: 45,
                  laborPrice: 30,
                },
                {
                  name: "Grelha de insuflamento",
                  unit: "pç",
                  qty: 4,
                  materialPrice: 180,
                  laborPrice: 50,
                },
              ],
            },
            {
              name: "Cobertura",
              rows: [],
            },
          ],
        },
        {
          system: "Detecção",
          bdi: 1.35,
          extrasPct: 6,
          bdiLayout: "row",
          footer: [{ kind: "points", label: "Dispositivos", value: 40 }],
          sections: [
            {
              name: "Geral",
              rows: [
                {
                  name: "Detector óptico",
                  unit: "pç",
                  qty: 40,
                  materialPrice: 120,
                  laborPrice: 40,
                },
              ],
            },
          ],
        },
      ],
    };

    const bytes = await buildBudgetWorkbook(payload);
    expect(bytes.byteLength).toBeGreaterThan(2000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumo", "Pressurização", "Detecção"]);

    // Verifica aba Pressurização (layout de colunas, fórmulas, congelamento e impressão)
    const press = wb.getWorksheet("Pressurização")!;
    expect(press.getCell("A1").value).toBe(payload.title);
    expect(press.getCell("I1").value).toBe("28/11/2026");
    expect(press.getCell("A2").value).toBe("PRESSURIZAÇÃO");
    expect(press.getCell("A8").value).toBe("ITEM");
    expect(press.getCell("E9").value).toBe("MATERIAL");
    expect(press.views[0]).toMatchObject({ state: "frozen", ySplit: 9 });
    expect(press.pageSetup.orientation).toBe("landscape");
    expect(press.pageSetup.paperSize).toBe(9);
    expect(press.pageSetup.scale).toBe(75);
    expect(press.pageSetup.printTitlesRow).toBe("8:9");

    // Linha 12 = 1.1 Duto galvanizado
    expect(press.getCell("A12").value).toBe("1.1");
    expect(press.getCell("B12").value).toBe("Duto galvanizado");
    expect(formulaOf(press.getCell("G12"))).toBe("E12+F12");
    expect(formulaOf(press.getCell("H12"))).toBe("ROUND(E12*D12,2)");
    expect(formulaOf(press.getCell("J12"))).toBe("ROUND(G12*D12,2)");

    // Sub-Total item 1 na linha 14
    expect(press.getCell("B14").value).toBe("Sub-Total item 1");
    expect(formulaOf(press.getCell("J14"))).toBe("SUM(J12:J13)");

    // Seção vazia (Cobertura na linha 16, subtotal na linha 17 somando a própria linha 16)
    expect(press.getCell("B16").value).toBe("Cobertura");
    expect(press.getCell("B17").value).toBe("Sub-Total item 2");
    expect(formulaOf(press.getCell("J17"))).toBe("SUM(J16:J16)");

    // Extras começam na linha 19 (Diversos, Transportes, Supervisão)
    expect(press.getCell("B19").value).toBe("Diversos");
    expect(formulaOf(press.getCell("E19"))).toBe("ROUND((SUM(J14,J17)*0.09)/3,2)");
    expect(press.getCell("B20").value).toBe("Transportes");
    expect(formulaOf(press.getCell("F20"))).toBe("E19");
    expect(press.getCell("B21").value).toBe("Supervisão e Projeto As Built");
    expect(formulaOf(press.getCell("F21"))).toBe("E19");

    // TOTAL GERAL na linha 23
    expect(press.getCell("A23").value).toBe("TOTAL GERAL");
    expect(formulaOf(press.getCell("J23"))).toBe("SUM(J14,J17)+SUM(J19:J21)");

    // Rodapé: Pontos (24), Custo por ponto (25), Fator material (26)
    expect(press.getCell("B24").value).toBe("Pontos");
    expect(press.getCell("E24").value).toBe(12);
    expect(formulaOf(press.getCell("E25"))).toBe("IF(E24=0,0,ROUND(J23/E24,2))");
    expect(formulaOf(press.getCell("E26"))).toBe("H23");
    expect(press.getCell("F26").value).toBe(1.15);
    expect(formulaOf(press.getCell("G26"))).toBe("ROUND(E26*F26,2)");

    // BDI em coluna (linha 28 cabeçalho, linha 29 BDI escolhido 1.40)
    expect(press.getCell("H28").value).toBe("BDI");
    expect(press.getCell("I28").value).toBe("VENDA");
    expect(press.getCell("J28").value).toBe("TOTAL");
    expect(press.getCell("H29").value).toBe(1.4);
    expect(formulaOf(press.getCell("J29"))).toBe("ROUND(J23*H29,2)");
    expect(formulaOf(press.getCell("I29"))).toBe("IF(E24=0,0,ROUND(J29/E24,2))");

    // Verifica aba Detecção (BDI em linha)
    const det = wb.getWorksheet("Detecção")!;
    // 1 seção (linha 11), 1 item (12), subtotal (13), branco (14), extras (15..17), branco (18), TOTAL GERAL (19)
    expect(det.getCell("A19").value).toBe("TOTAL GERAL");
    expect(det.getCell("B20").value).toBe("Dispositivos");
    expect(det.getCell("B21").value).toBe("BDI");
    expect(det.getCell("E21").value).toBe(1.35);
    expect(det.getCell("B22").value).toBe("Venda");
    expect(det.getCell("B23").value).toBe("Venda Total");
    expect(formulaOf(det.getCell("E23"))).toBe("ROUND(J19*E21,2)");
    expect(formulaOf(det.getCell("E22"))).toBe("IF(E20=0,0,ROUND(E23/E20,2))");

    // Verifica Resumo
    const resumo = wb.getWorksheet("Resumo")!;
    expect(resumo.getCell("A2").value).toBe("RESUMO GERAL");
    expect(resumo.getCell("B12").value).toBe("Pressurização");
    expect(resumo.getCell("H12").value).toBe(1.4);
    expect(resumo.getCell("B13").value).toBe("Detecção");
    expect(resumo.getCell("H13").value).toBe(1.35);
    expect(resumo.getCell("A15").value).toBe("TOTAL");
    expect(formulaOf(resumo.getCell("H15"))).toBe("IF(G15=0,0,I15/G15)");
    expect(resumo.getCell("F16").value).toBe("BDI");
    expect(resumo.getCell("F17").value).toBe(1.3);
    expect(resumo.getCell("F22").value).toBe(1.55);
  });

  it("omite a aba Resumo quando resumo=false", async () => {
    const bytes = await buildBudgetWorkbook({
      title: "Planilha",
      system: "VRF",
      client: "",
      site: "",
      proposalNumber: "",
      estimator: "",
      currency: "BRL",
      date: "28/11/2026",
      extrasPct: 9,
      bdi: 1.4,
      resumo: false,
      sheets: [
        {
          system: "VRF",
          bdi: 1.4,
          extrasPct: 9,
          bdiLayout: "column",
          footer: [],
          sections: [],
        },
      ],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["VRF"]);
  });
});
