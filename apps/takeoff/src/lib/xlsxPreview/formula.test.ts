import { describe, expect, it } from "vitest";
import {
  colIndex,
  colLetters,
  excelRound,
  FormulaError,
  localizeFormula,
  type RawCell,
  sheetEvaluator,
} from "./formula";

/** An evaluator over a little sheet given as { "A1": value }. */
function sheet(cells: Record<string, RawCell>) {
  const read = sheetEvaluator((c, r) => cells[`${colLetters(c)}${r}`] ?? null);
  return (address: string) => {
    const m = /^([A-Z]+)(\d+)$/.exec(address)!;
    return read(colIndex(m[1]), Number(m[2]));
  };
}

const f = (formula: string) => ({ formula });

describe("formulas of the preview", () => {
  it("evaluates what the budget workbook writes", () => {
    const at = sheet({
      D12: 4,
      E12: 2350,
      F12: 310,
      G12: f("E12+F12"),
      H12: f("ROUND(E12*D12,2)"),
      J12: f("ROUND(G12*D12,2)"),
      J13: f("SUM(J12:J12)"),
      J14: f("SUM(J13,J13)+SUM(J12:J13)"),
      E20: 0,
      E21: f("IF(E20=0,0,ROUND(J13/E20,2))"),
      E22: f("ROUND((SUM(J13)*0.09)/3,2)"),
    });
    expect(at("G12")).toBe(2660);
    expect(at("H12")).toBe(9400);
    expect(at("J12")).toBe(10640);
    expect(at("J14")).toBe(42560);
    expect(at("E21")).toBe(0);
    expect(at("E22")).toBe(319.2);
  });

  it("follows Excel on blanks, text, precedence and errors", () => {
    const at = sheet({
      A1: "texto",
      A2: f("B9+1"),
      A3: f("SUM(A1:B2)"),
      A4: f("A1+1"),
      A5: f("1/0"),
      A6: f("A5*2"),
      A7: f("VLOOKUP(1,A1:A2,1)"),
      A8: f("-2^2+2*3"),
      A9: f('"R$ "&A2'),
      A10: f("B9"),
      A11: f("A12"),
      A12: f("A11"),
    });
    expect(at("A2")).toBe(1);
    expect(at("A3")).toBe(1);
    expect(at("A4")).toEqual(new FormulaError("#VALOR!"));
    expect(at("A5")).toEqual(new FormulaError("#DIV/0!"));
    expect(at("A6")).toEqual(new FormulaError("#DIV/0!"));
    expect(at("A7")).toEqual(new FormulaError("#NOME?"));
    expect(at("A8")).toBe(10);
    expect(at("A9")).toBe("R$ 1");
    // a formula pointing at a blank cell shows 0; a loop does not hang
    expect(at("A10")).toBe(0);
    expect(at("A11")).toBe(0);
  });

  it("rounds half away from zero without binary drift", () => {
    expect(excelRound(1.005, 2)).toBe(1.01);
    expect(excelRound(-2.5, 0)).toBe(-3);
    expect(excelRound(1234.5678, -2)).toBe(1200);
  });

  it("writes formulas as a Brazilian Excel shows them", () => {
    expect(localizeFormula("ROUND(E12*D12,2)")).toBe("=ARRED(E12*D12;2)");
    expect(localizeFormula("IF(E30=0,0,ROUND(J28/E30,2))")).toBe("=SE(E30=0;0;ARRED(J28/E30;2))");
    expect(localizeFormula("SUM(J13,J17)*0.09")).toBe("=SOMA(J13;J17)*0,09");
  });

  it("maps column letters both ways", () => {
    expect(colLetters(1)).toBe("A");
    expect(colLetters(10)).toBe("J");
    expect(colLetters(27)).toBe("AA");
    expect(colIndex("AA")).toBe(27);
  });
});
