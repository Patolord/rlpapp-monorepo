import { describe, expect, it } from "vitest";
import { type BudgetLinks, createBudgetWorkbook } from "../xlsxBudgetWriter";
import type { SheetExport } from "../xlsxExport";
import { cellRole, editorText, parseTypedBdi, parseTypedNumber, typedEdit } from "./sheetEdit";

const payload = (bdiLayout: "column" | "row"): SheetExport => ({
  title: "Planilha Orçamentária",
  system: "Obra",
  client: "Cliente",
  site: "Obra",
  proposalNumber: "1",
  estimator: "Orçamentista",
  currency: "BRL",
  date: "04/12/2026",
  extrasPct: 9,
  bdi: 1.4,
  resumo: true,
  sheets: [
    {
      system: "Pressurização",
      bdi: 1.42,
      extrasPct: 9,
      bdiLayout,
      footer: [],
      sections: [
        {
          name: "Equipamentos",
          rows: [
            {
              itemId: "fan",
              name: "Ventilador",
              unit: "pç",
              qty: 1,
              materialPrice: 100,
              laborPrice: 10,
            },
            {
              itemId: "damper",
              name: "Damper",
              unit: "pç",
              qty: 2,
              materialPrice: 5,
              laborPrice: 1,
            },
          ],
        },
      ],
    },
  ],
});

function linksOf(sheet: SheetExport): BudgetLinks {
  const links: BudgetLinks = { sheets: new Map() };
  createBudgetWorkbook(sheet, links);
  return links;
}

describe("editing the takeoff through the Planilha page", () => {
  it("knows which cells are an item's description, prices and the tab's BDI", () => {
    const links = linksOf(payload("column"));
    const tab = links.sheets.get("Pressurização");
    expect(tab?.system).toBe("Pressurização");
    // section title on row 11, items from row 12
    expect([...(tab?.itemRows ?? [])]).toEqual([
      [12, "fan"],
      [13, "damper"],
    ]);
    const role = (row: number, col: number, prices = true) =>
      cellRole(links, "Pressurização", row, col, { prices });
    expect(role(12, 2)).toEqual({ kind: "itemName", itemId: "fan" });
    expect(role(13, 5)).toEqual({ kind: "materialPrice", itemId: "damper" });
    expect(role(13, 6)).toEqual({ kind: "laborPrice", itemId: "damper" });
    // quantity and totals point at the item without being editable
    expect(role(12, 4)).toEqual({ kind: "item", itemId: "fan" });
    expect(role(12, 10)).toEqual({ kind: "item", itemId: "fan" });
    // "Só quantidades" prints no prices: nothing to edit there
    expect(role(12, 5, false)).toEqual({ kind: "item", itemId: "fan" });
    expect(role(11, 2)).toBeNull();
    expect(cellRole(links, "Resumo", 12, 2, { prices: true })).toBeNull();
    // the BDI ladder's first line, in column H
    expect(tab?.bdi.col).toBe(8);
    expect(role(tab?.bdi.row ?? 0, 8)).toEqual({ kind: "bdi", system: "Pressurização" });
  });

  it("finds the BDI on the row layout too", () => {
    const tab = linksOf(payload("row")).sheets.get("Pressurização");
    expect(tab?.bdi.col).toBe(5);
  });

  it("reads numbers typed the Brazilian way or the plain way", () => {
    expect(parseTypedNumber("1.234,56")).toBe(1234.56);
    expect(parseTypedNumber("R$ 1.234")).toBe(1234);
    expect(parseTypedNumber("1234.5")).toBe(1234.5);
    expect(parseTypedNumber("19500,5")).toBe(19500.5);
    expect(parseTypedNumber("12")).toBe(12);
    expect(parseTypedNumber("abc")).toBeNull();
    expect(parseTypedNumber("")).toBeNull();
    expect(parseTypedBdi("142%")).toBe(1.42);
    expect(parseTypedBdi("138")).toBe(1.38);
    expect(parseTypedBdi("1,35")).toBe(1.35);
    expect(parseTypedBdi("0")).toBeNull();
    expect(parseTypedBdi("x")).toBeNull();
  });

  it("turns what was typed into the change it means, or refuses it", () => {
    expect(typedEdit({ kind: "materialPrice", itemId: "fan" }, "19.500,505")).toEqual({
      kind: "item",
      itemId: "fan",
      patch: { materialPrice: 19500.51 },
    });
    expect(typedEdit({ kind: "laborPrice", itemId: "fan" }, "")).toEqual({
      kind: "item",
      itemId: "fan",
      patch: { laborPrice: 0 },
    });
    expect(typedEdit({ kind: "laborPrice", itemId: "fan" }, "-3").kind).toBe("error");
    expect(typedEdit({ kind: "itemName", itemId: "fan" }, "  Ventilador novo ")).toEqual({
      kind: "item",
      itemId: "fan",
      patch: { name: "Ventilador novo" },
    });
    expect(typedEdit({ kind: "itemName", itemId: "fan" }, "   ").kind).toBe("error");
    expect(typedEdit({ kind: "bdi", system: "Exaustão" }, "138%")).toEqual({
      kind: "discipline",
      system: "Exaustão",
      patch: { bdi: 1.38 },
    });
  });

  it("opens the editor with the value as one would type it", () => {
    expect(editorText({ kind: "bdi", system: "X" }, "1,42")).toBe("142%");
    expect(editorText({ kind: "materialPrice", itemId: "a" }, "19500,5")).toBe("19500,5");
  });
});
