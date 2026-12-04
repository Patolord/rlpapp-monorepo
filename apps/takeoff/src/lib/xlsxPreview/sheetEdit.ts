import type { BudgetLinks } from "../xlsxBudgetWriter";

/**
 * What a cell of the Planilha page is in the takeoff, and how typing into it changes the
 * takeoff. The sheet is drawn from the takeoff, so an edit never touches the sheet: it changes
 * the item or the discipline, and the sheet is drawn again from the result.
 *
 * Editable: an item's description (B) and unit prices of material (E) and labour (F), and the
 * tab's own BDI (the highlighted one under TOTAL GERAL). Quantities come from the markings and
 * the totals are formulas, so the other cells of an item line only point at the item.
 */

export type EditTarget =
  | { kind: "itemName"; itemId: string }
  | { kind: "materialPrice"; itemId: string }
  | { kind: "laborPrice"; itemId: string }
  | { kind: "bdi"; system: string };

export type CellRole = EditTarget | { kind: "item"; itemId: string };

/** Columns of the budget sheets (A = 1). */
const COL_DESC = 2;
const COL_U_MAT = 5;
const COL_U_LAB = 6;

export function cellRole(
  links: BudgetLinks,
  sheet: string,
  row: number,
  col: number,
  options: { prices: boolean },
): CellRole | null {
  const tab = links.sheets.get(sheet);
  if (!tab) return null;
  if (tab.bdi.row === row && tab.bdi.col === col) return { kind: "bdi", system: tab.system };
  const itemId = tab.itemRows.get(row);
  if (!itemId) return null;
  if (col === COL_DESC) return { kind: "itemName", itemId };
  // "Só quantidades" prints the prices blank: nothing there to edit
  if (options.prices && col === COL_U_MAT) return { kind: "materialPrice", itemId };
  if (options.prices && col === COL_U_LAB) return { kind: "laborPrice", itemId };
  return { kind: "item", itemId };
}

export const isEditable = (role: CellRole | null): role is EditTarget =>
  role !== null && role.kind !== "item";

/**
 * A number typed the Brazilian way or the plain way: "1.234,56", "1234,56", "1234.56",
 * "R$ 1.234", "12". Null when it is not a number.
 */
export function parseTypedNumber(text: string): number | null {
  let s = text.replace(/R\$|\s/g, "");
  if (s === "") return null;
  if (s.includes(",")) {
    // the comma is the decimal mark: dots group thousands
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    // "1.234" or "12.345.678": thousands, as Excel in pt-BR reads it
    s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(n) ? n : null;
}

/** A BDI typed as a percentage ("142%", "142") or as a factor ("1,42"): the factor. */
export function parseTypedBdi(text: string): number | null {
  const percent = text.includes("%");
  const n = parseTypedNumber(text.replace("%", ""));
  if (n === null || n <= 0) return null;
  // a factor is between 1 and a few; a percentage of the cost is 100 or more
  return percent || n >= 10 ? n / 100 : n;
}

/**
 * What the cell editor starts with, from what the formula bar shows (`CellView.input`): the
 * value as one would type it, the BDI as a percentage like the cell prints it.
 */
export function editorText(target: EditTarget, input: string): string {
  if (target.kind !== "bdi") return input;
  const n = parseTypedNumber(input);
  return n === null ? input : `${String(Math.round(n * 10000) / 100).replace(".", ",")}%`;
}

/** The change to the takeoff that typing `text` into the cell means, or why it means none. */
export type TypedEdit =
  | {
      kind: "item";
      itemId: string;
      patch: { name?: string; materialPrice?: number; laborPrice?: number };
    }
  | { kind: "discipline"; system: string; patch: { bdi: number } }
  | { kind: "error"; message: string };

export function typedEdit(target: EditTarget, text: string): TypedEdit {
  switch (target.kind) {
    case "itemName": {
      const name = text.trim();
      if (!name) return { kind: "error", message: "A descrição do item não pode ficar vazia." };
      return { kind: "item", itemId: target.itemId, patch: { name } };
    }
    case "materialPrice":
    case "laborPrice": {
      const n = text.trim() === "" ? 0 : parseTypedNumber(text);
      if (n === null || n < 0) {
        return { kind: "error", message: `"${text}" não é um preço: use por exemplo 1.234,56.` };
      }
      const price = Math.round(n * 100) / 100;
      return {
        kind: "item",
        itemId: target.itemId,
        patch: target.kind === "materialPrice" ? { materialPrice: price } : { laborPrice: price },
      };
    }
    case "bdi": {
      const bdi = parseTypedBdi(text);
      if (bdi === null) {
        return { kind: "error", message: `"${text}" não é um BDI: use por exemplo 142% ou 1,42.` };
      }
      return {
        kind: "discipline",
        system: target.system,
        patch: { bdi: Math.round(bdi * 10000) / 10000 },
      };
    }
  }
}
