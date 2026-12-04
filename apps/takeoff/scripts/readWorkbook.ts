/**
 * An .xlsx as plain rows of cells for the eval's reference parsers (src/lib/eval/budgetWorkbook.ts,
 * ductReference.ts): what each cell shows (a formula's last result), which sheets are hidden and
 * which other sheets each one's formulas point at. Cells keep their place: `rows[r][c]` is row
 * r + 1, column c + 1 of the sheet.
 */
import ExcelJS from "exceljs";
import type { WorkbookSheet } from "../src/lib/eval/budgetWorkbook";

/** Sheet names in a formula: `'Exaustão Mec.'!H40` or `Detecção!H12`. */
const SHEET_REF = /(?:'((?:[^']|'')+)'|([\p{L}\p{N}_.]+))!/gu;

function plain(value: ExcelJS.CellValue, refs: Set<string>): unknown {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString();
  if ("richText" in value) return value.richText.map((t) => t.text).join("");
  if ("formula" in value || "sharedFormula" in value) {
    const formula = "formula" in value ? value.formula : undefined;
    for (const m of formula?.matchAll(SHEET_REF) ?? []) {
      refs.add((m[1] ?? m[2]).replace(/''/g, "'"));
    }
    const result = value.result;
    return typeof result === "string" || typeof result === "number" ? result : "";
  }
  if ("text" in value) return String(value.text ?? "");
  return "";
}

export async function readWorkbook(path: string): Promise<WorkbookSheet[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  return wb.worksheets.map((ws) => {
    const rows: unknown[][] = [];
    const refs = new Set<string>();
    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const cells: unknown[] = [];
      row.eachCell({ includeEmpty: false }, (c, col) => {
        cells[col - 1] = plain(c.value, refs);
      });
      rows[n - 1] = Array.from(cells, (v) => v ?? "");
    });
    return {
      name: ws.name,
      rows: Array.from(rows, (r) => r ?? []),
      hidden: ws.state !== "visible",
      refs: [...refs],
    };
  });
}
