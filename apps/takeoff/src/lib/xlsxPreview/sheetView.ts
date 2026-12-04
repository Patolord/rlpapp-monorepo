import type ExcelJS from "exceljs";
import {
  colIndex,
  colLetters,
  FormulaError,
  type FormulaValue,
  localizeFormula,
  type RawCell,
  sheetEvaluator,
} from "./formula";
import { formatNumber } from "./numberFormat";

/**
 * A worksheet built in memory (ExcelJS) turned into what the preview draws: column widths and
 * row heights in pixels, merged cells as spans, each cell's shown text (formulas evaluated,
 * numbers through their format) and its look, and the edges between cells resolved once so
 * the grid can draw only right and bottom borders. Pure: the React grid only lays it out.
 */

export interface Edge {
  /** Pixels at 100% zoom. */
  width: number;
  style: "solid" | "dotted" | "dashed" | "double";
  color: string;
}

export interface CellView {
  row: number;
  col: number;
  /** "H12". */
  address: string;
  colSpan: number;
  rowSpan: number;
  /** Width and height in pixels at 100% (the sum of the spanned columns and rows). */
  width: number;
  height: number;
  /** What the cell shows. */
  text: string;
  /** Pinned to the left edge before the text (the "R$" of an accounting format). */
  prefix?: string;
  /** What the formula bar shows: `=ARRED(E12*D12;2)`, the typed number or text. */
  input: string;
  fontFamily: string;
  /** Points. */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  fill?: string;
  hAlign: "left" | "center" | "right";
  vAlign: "top" | "middle" | "bottom";
  wrap: boolean;
  /** Right and bottom edges (an explicit border or the gridline); top and left only on the first row and column. */
  right: Edge | null;
  bottom: Edge | null;
  top: Edge | null;
  left: Edge | null;
  /**
   * Width in pixels that unwrapped text may run over into the empty cells to its right, as
   * Excel lets it; 0 when it stays inside the cell.
   */
  spill: number;
}

export interface RowView {
  row: number;
  /** Pixels at 100%. */
  height: number;
  /** The cells drawn in this row: those covered by a merge are left out. */
  cells: CellView[];
}

export interface SheetView {
  name: string;
  /** Pixels at 100%, column A first. */
  columns: number[];
  rows: RowView[];
  /** Rows frozen at the top (the "Congelar painéis" of the sheet). */
  frozenRows: number;
}

/** Excel's gridline colour. */
export const GRIDLINE: Edge = { width: 1, style: "solid", color: "#e1e1e1" };

const DEFAULT_COL_WIDTH = 8.43;
const DEFAULT_ROW_HEIGHT = 15;

/** Column width in characters to pixels, as Excel draws it at 100% with its default font. */
export const columnPx = (chars: number) => Math.round(chars * 7 + 5);
/** Row height in points to pixels. */
export const rowPx = (points: number) => Math.round((points * 4) / 3);

const EDGE_RANK: Record<string, number> = {
  hair: 1,
  dotted: 2,
  dashDotDot: 3,
  dashDot: 3,
  dashed: 4,
  thin: 5,
  mediumDashDotDot: 6,
  slantDashDot: 6,
  mediumDashDot: 6,
  mediumDashed: 7,
  medium: 8,
  double: 9,
  thick: 10,
};

function argbToCss(argb: string | undefined, fallback: string): string {
  if (!argb || argb.length < 6) return fallback;
  return `#${argb.slice(-6).toLowerCase()}`;
}

function edgeOf(b: Partial<ExcelJS.Border> | undefined): Edge | null {
  if (!b?.style) return null;
  const color = argbToCss(b.color?.argb, "#000000");
  switch (b.style) {
    case "hair":
      return { width: 1, style: "dotted", color };
    case "dotted":
      return { width: 1, style: "dotted", color };
    case "dashed":
    case "dashDot":
    case "dashDotDot":
      return { width: 1, style: "dashed", color };
    case "medium":
      return { width: 2, style: "solid", color };
    case "mediumDashed":
    case "mediumDashDot":
    case "mediumDashDotDot":
    case "slantDashDot":
      return { width: 2, style: "dashed", color };
    case "double":
      return { width: 3, style: "double", color };
    case "thick":
      return { width: 3, style: "solid", color };
    default:
      return { width: 1, style: "solid", color };
  }
}

/** The stronger of the two borders that meet on one edge, as Excel draws the shared line. */
function stronger(
  a: Partial<ExcelJS.Border> | undefined,
  b: Partial<ExcelJS.Border> | undefined,
): Partial<ExcelJS.Border> | undefined {
  const ra = a?.style ? (EDGE_RANK[a.style] ?? 5) : 0;
  const rb = b?.style ? (EDGE_RANK[b.style] ?? 5) : 0;
  return ra >= rb ? (ra > 0 ? a : undefined) : b;
}

function parseRange(range: string): { r1: number; c1: number; r2: number; c2: number } | null {
  const m = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/i.exec(range);
  if (!m) return null;
  const [c1, r1, c2, r2] = [colIndex(m[1]), Number(m[2]), colIndex(m[3]), Number(m[4])];
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

function rawValue(v: ExcelJS.CellValue): RawCell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (v instanceof Date) return v.toLocaleDateString("pt-BR");
  if (typeof v === "object") {
    if ("formula" in v && typeof v.formula === "string") return { formula: v.formula };
    if ("sharedFormula" in v && typeof v.sharedFormula === "string") {
      // shared formulas carry a result only; the workbooks the app writes have none
      const r = (v as { result?: unknown }).result;
      return typeof r === "number" || typeof r === "string" ? r : null;
    }
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join("");
    if ("text" in v && typeof v.text === "string") return v.text;
    if ("error" in v) return String(v.error);
  }
  return null;
}

/** Rough text width in pixels, to know how far unwrapped text runs past its cell. */
function textWidth(text: string, sizePt: number, bold: boolean): number {
  return text.length * ((sizePt * 4) / 3) * (bold ? 0.6 : 0.55);
}

/** The preview of one worksheet. */
export function sheetView(ws: ExcelJS.Worksheet): SheetView {
  const rowCount = ws.rowCount;
  const colCount = Math.max(ws.columnCount, ws.actualColumnCount, 1);

  const columns: number[] = [];
  for (let c = 1; c <= colCount; c++) {
    columns.push(columnPx(ws.getColumn(c).width ?? DEFAULT_COL_WIDTH));
  }
  const heights: number[] = [0];
  for (let r = 1; r <= rowCount; r++) {
    heights.push(rowPx(ws.getRow(r).height ?? DEFAULT_ROW_HEIGHT));
  }

  // merges: the master's span, and every other cell of the area marked as covered
  const spans = new Map<string, { rows: number; cols: number }>();
  const covered = new Set<string>();
  /** For any cell inside a merge, the bottom-right corner of the area it belongs to. */
  const areaOf = new Map<string, { r1: number; c1: number; r2: number; c2: number }>();
  const key = (r: number, c: number) => `${r}:${c}`;
  for (const range of ws.model.merges ?? []) {
    const a = parseRange(range);
    if (!a) continue;
    spans.set(key(a.r1, a.c1), { rows: a.r2 - a.r1 + 1, cols: a.c2 - a.c1 + 1 });
    for (let r = a.r1; r <= a.r2; r++) {
      for (let c = a.c1; c <= a.c2; c++) {
        areaOf.set(key(r, c), a);
        if (r !== a.r1 || c !== a.c1) covered.add(key(r, c));
      }
    }
  }

  const raw = (c: number, r: number): RawCell => {
    if (covered.has(key(r, c)) || r > rowCount || c > colCount) return null;
    return rawValue(ws.getCell(r, c).value);
  };
  const read = sheetEvaluator(raw);
  const isEmpty = (r: number, c: number) =>
    c <= colCount && !areaOf.has(key(r, c)) && raw(c, r) === null;
  const border = (r: number, c: number): Partial<ExcelJS.Borders> =>
    r >= 1 && c >= 1 && r <= rowCount && c <= colCount ? (ws.getCell(r, c).border ?? {}) : {};
  const fillOf = (r: number, c: number): string | undefined => {
    if (r < 1 || c < 1 || r > rowCount || c > colCount) return undefined;
    const f = ws.getCell(r, c).fill;
    return f?.type === "pattern" && f.pattern === "solid"
      ? argbToCss(f.fgColor?.argb, "#ffffff")
      : undefined;
  };

  /** Edges where text runs over the gridline, so the gridline is not drawn (as in Excel). */
  const spilledOver = new Set<string>();

  const rows: RowView[] = [];
  for (let r = 1; r <= rowCount; r++) {
    const cells: CellView[] = [];
    for (let c = 1; c <= colCount; c++) {
      if (covered.has(key(r, c))) continue;
      const cell = ws.getCell(r, c);
      const span = spans.get(key(r, c)) ?? { rows: 1, cols: 1 };
      const r2 = r + span.rows - 1;
      const c2 = c + span.cols - 1;

      const rv = raw(c, r);
      const value: FormulaValue = rv !== null && typeof rv === "object" ? read(c, r) : rv;
      const font = cell.font ?? {};
      const fontSize = font.size ?? 11;
      const bold = Boolean(font.bold);

      let text = "";
      let prefix: string | undefined;
      let color = argbToCss(font.color?.argb, "#000000");
      let defaultAlign: CellView["hAlign"] = "left";
      if (value instanceof FormulaError) {
        text = value.code;
        defaultAlign = "center";
      } else if (typeof value === "number") {
        const shown = formatNumber(value, cell.numFmt);
        text = shown.text;
        prefix = shown.prefix;
        if (shown.color) color = shown.color;
        defaultAlign = "right";
      } else if (typeof value === "boolean") {
        text = value ? "VERDADEIRO" : "FALSO";
        defaultAlign = "center";
      } else if (typeof value === "string") {
        text = value;
      }

      const align = cell.alignment ?? {};
      const hAlign: CellView["hAlign"] =
        align.horizontal === "center" || align.horizontal === "centerContinuous"
          ? "center"
          : align.horizontal === "right"
            ? "right"
            : align.horizontal === "left" || align.horizontal === "justify"
              ? "left"
              : defaultAlign;
      const vAlign: CellView["vAlign"] =
        align.vertical === "top" ? "top" : align.vertical === "middle" ? "middle" : "bottom";
      const wrap = Boolean(align.wrapText);

      let width = 0;
      for (let k = c; k <= c2; k++) width += columns[k - 1];
      let height = 0;
      for (let k = r; k <= r2; k++) height += heights[k];

      // text that does not fit runs over the empty cells to its right
      let spill = 0;
      if (
        typeof value === "string" &&
        hAlign === "left" &&
        !wrap &&
        span.cols === 1 &&
        span.rows === 1
      ) {
        const need = textWidth(text, fontSize, bold) + 4;
        let reach = width;
        let k = c + 1;
        while (reach < need && isEmpty(r, k)) {
          spilledOver.add(key(r, k - 1));
          reach += columns[k - 1];
          k += 1;
        }
        if (reach > width) spill = reach;
      }

      const fill = fillOf(r, c);
      const rightOf = stronger(border(r, c2).right, border(r, c2 + 1).left);
      const belowOf = stronger(border(r2, c).bottom, border(r2 + 1, c).top);
      // a filled cell hides the gridlines around it
      const gridRight = fill || fillOf(r, c2 + 1) ? null : GRIDLINE;
      const gridBottom = fill || fillOf(r2 + 1, c) ? null : GRIDLINE;

      cells.push({
        row: r,
        col: c,
        address: `${colLetters(c)}${r}`,
        colSpan: span.cols,
        rowSpan: span.rows,
        width,
        height,
        text,
        prefix,
        input:
          rv !== null && typeof rv === "object"
            ? localizeFormula(rv.formula)
            : typeof rv === "number"
              ? String(rv).replace(".", ",")
              : typeof rv === "boolean"
                ? rv
                  ? "VERDADEIRO"
                  : "FALSO"
                : (rv ?? ""),
        fontFamily: font.name ?? "Calibri",
        fontSize,
        bold,
        italic: Boolean(font.italic),
        underline: Boolean(font.underline),
        color,
        fill,
        hAlign,
        vAlign,
        wrap,
        right: edgeOf(rightOf) ?? gridRight,
        bottom: edgeOf(belowOf) ?? gridBottom,
        top: r === 1 ? edgeOf(border(r, c).top) : null,
        left: c === 1 ? edgeOf(border(r, c).left) : null,
        spill,
      });
    }
    rows.push({ row: r, height: heights[r], cells });
  }

  // drop the gridline under spilled text (explicit borders stay)
  for (const row of rows) {
    for (const cell of row.cells) {
      if (spilledOver.has(key(cell.row, cell.col)) && cell.right === GRIDLINE) cell.right = null;
    }
  }

  const view = ws.views?.[0];
  const frozenRows = view?.state === "frozen" ? (view.ySplit ?? 0) : 0;
  return { name: ws.name, columns, rows, frozenRows };
}

/** Every sheet of the workbook, in tab order. */
export function workbookView(wb: ExcelJS.Workbook): SheetView[] {
  return wb.worksheets.map(sheetView);
}
