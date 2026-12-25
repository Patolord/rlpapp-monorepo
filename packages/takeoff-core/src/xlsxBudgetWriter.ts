import ExcelJS from "exceljs";
import type { SheetExport } from "./xlsxExport";

/**
 * Pure-TypeScript ExcelJS port of the Planilha Orçamentária workbook builder
 * (`apps/takeoff/src-tauri/src/lib.rs` `export_xlsx`), so the web app exports
 * identical RLP-formatted `.xlsx` workbooks (formulas, styles, BDI ladders,
 * Resumo tab, freeze panes, and A4 landscape print setup) without Rust.
 */

// 1-based column indices matching A..J of the budget sheets.
const COL_ITEM = 1; // A
const COL_DESC = 2; // B
const COL_UNIT = 3; // C
const COL_QTY = 4; // D
const COL_U_MAT = 5; // E
const COL_U_LAB = 6; // F
const COL_U_TOT = 7; // G
const COL_T_MAT = 8; // H
const COL_T_LAB = 9; // I
const COL_T_TOT = 10; // J

const NAVY = "FF000080";
const HEADER_FILL = "FFF2F2F2";
const CHOSEN_FILL = "FFFFFF00";

const FMT_PRICE = '#,##0.00;[Red]-#,##0.00;"-"';
const FMT_QTY = 'General;-General;"-"';
const FMT_FACTOR = '0.00;-0.00;"-"';
const FMT_ACCOUNTING = '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)';
const FMT_MONEY_BRL = '_-"R$" * #,##0.00_-;-"R$" * #,##0.00_-;_-"R$" * "-"??_-;_-@_-';

const BDI_OPTIONS = [1.3, 1.35, 1.4, 1.45, 1.5] as const;

type SystemSheet = SheetExport["sheets"][number];

interface CellStyle {
  font?: Partial<ExcelJS.Font>;
  alignment?: Partial<ExcelJS.Alignment>;
  border?: Partial<ExcelJS.Borders>;
  fill?: ExcelJS.Fill;
  numFmt?: string;
}

function cellRef(col: number, row: number): string {
  const letter = String.fromCharCode(64 + col);
  return `${letter}${row}`;
}

/** Excel worksheet names: at most 31 chars, none of []:*?/\ and case-insensitively unique. */
export function sanitizeSheetName(raw: string, taken: readonly string[]): string {
  const cleaned = raw
    .replace(/[[\]:*?/\\]/g, "-")
    .trim()
    .slice(0, 31);
  const base = cleaned || "Orçamento";
  let name = base;
  let n = 2;
  const has = (candidate: string) => taken.some((t) => t.toLowerCase() === candidate.toLowerCase());
  while (has(name)) {
    const suffix = ` (${n})`;
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    n += 1;
  }
  return name;
}

function arial(size: number, extra: Partial<ExcelJS.Font> = {}): Partial<ExcelJS.Font> {
  return { name: "Arial", size, ...extra };
}

function solidFill(argb: string): ExcelJS.Fill {
  return { type: "pattern", pattern: "solid", fgColor: { argb } };
}

const HAIR: Partial<ExcelJS.Border> = { style: "hair" };
const THIN: Partial<ExcelJS.Border> = { style: "thin" };
const MEDIUM: Partial<ExcelJS.Border> = { style: "medium" };

function buildStyles() {
  const rowBase = (font: Partial<ExcelJS.Font>, extra: CellStyle = {}): CellStyle => ({
    font: { ...font, color: { argb: NAVY } },
    border: { top: HAIR, bottom: HAIR, left: THIN, right: THIN },
    alignment: { vertical: "middle", ...extra.alignment },
    numFmt: extra.numFmt,
    fill: extra.fill,
  });

  return {
    title: {
      font: arial(16, { bold: true }),
      alignment: { horizontal: "left", vertical: "middle" },
      border: { top: MEDIUM, bottom: MEDIUM },
    } satisfies CellStyle,
    date: {
      font: arial(12),
      alignment: { horizontal: "center", vertical: "middle" },
      border: { top: MEDIUM, bottom: MEDIUM },
    } satisfies CellStyle,
    bandSystem: {
      font: arial(14, { bold: true, color: { argb: NAVY } }),
    } satisfies CellStyle,
    band: {
      font: arial(12, { bold: true }),
    } satisfies CellStyle,
    header: {
      font: arial(10, { bold: true }),
      alignment: { horizontal: "center", vertical: "middle", wrapText: true },
      border: { top: THIN, bottom: THIN, left: THIN, right: THIN },
      fill: solidFill(HEADER_FILL),
    } satisfies CellStyle,
    text: rowBase(arial(10), { alignment: { horizontal: "left" } }),
    textBold: rowBase(arial(10, { bold: true }), { alignment: { horizontal: "left" } }),
    center: rowBase(arial(10), { alignment: { horizontal: "center" } }),
    centerWrap: rowBase(arial(10), { alignment: { horizontal: "center", wrapText: true } }),
    qty: rowBase(arial(10), {
      numFmt: FMT_QTY,
      alignment: { horizontal: "center", wrapText: true },
    }),
    price: rowBase(arial(10), {
      numFmt: FMT_PRICE,
      alignment: { horizontal: "right" },
    }),
    factorBold: rowBase(arial(10, { bold: true }), {
      numFmt: FMT_FACTOR,
      alignment: { horizontal: "center" },
    }),
    accBold: rowBase(arial(10, { bold: true }), {
      numFmt: FMT_ACCOUNTING,
      alignment: { horizontal: "right" },
    }),
    totalLabel: {
      font: arial(12, { bold: true }),
      alignment: { vertical: "middle" },
      border: { top: MEDIUM, bottom: MEDIUM },
    } satisfies CellStyle,
    totalAcc: {
      font: arial(12, { bold: true }),
      numFmt: FMT_ACCOUNTING,
      alignment: { vertical: "middle" },
      border: { top: MEDIUM, bottom: MEDIUM, left: MEDIUM, right: MEDIUM },
    } satisfies CellStyle,
    totalBig: {
      font: arial(14, { bold: true }),
      numFmt: FMT_ACCOUNTING,
      alignment: { vertical: "middle" },
      border: { top: MEDIUM, bottom: MEDIUM, left: MEDIUM, right: MEDIUM },
    } satisfies CellStyle,
    bdiPct: {
      font: arial(10),
      numFmt: "0%",
      alignment: { horizontal: "center" },
    } satisfies CellStyle,
    bdiPctChosen: {
      font: arial(10, { bold: true }),
      numFmt: "0%",
      alignment: { horizontal: "center" },
      fill: solidFill(CHOSEN_FILL),
    } satisfies CellStyle,
    bdiMoney: {
      font: arial(10),
      numFmt: FMT_MONEY_BRL,
    } satisfies CellStyle,
    bdiMoneyChosen: {
      font: arial(10, { bold: true }),
      numFmt: FMT_MONEY_BRL,
      fill: solidFill(CHOSEN_FILL),
    } satisfies CellStyle,
    bdiNum: {
      font: arial(10),
      numFmt: FMT_PRICE,
      alignment: { horizontal: "right" },
    } satisfies CellStyle,
    bdiNumChosen: {
      font: arial(10, { bold: true }),
      numFmt: FMT_PRICE,
      alignment: { horizontal: "right" },
      fill: solidFill(CHOSEN_FILL),
    } satisfies CellStyle,
    footLabel: {
      font: arial(10, { bold: true, color: { argb: NAVY } }),
      alignment: { horizontal: "right" },
    } satisfies CellStyle,
    footUnit: {
      font: arial(10, { color: { argb: NAVY } }),
      alignment: { horizontal: "center" },
    } satisfies CellStyle,
    footNum: {
      font: arial(10, { color: { argb: NAVY } }),
      numFmt: FMT_PRICE,
      alignment: { horizontal: "right" },
    } satisfies CellStyle,
    footMoney: {
      font: arial(10, { color: { argb: NAVY } }),
      numFmt: FMT_MONEY_BRL,
    } satisfies CellStyle,
    footFactor: {
      font: arial(10, { color: { argb: NAVY } }),
      numFmt: "0.00",
      alignment: { horizontal: "right" },
    } satisfies CellStyle,
    footHead: {
      font: arial(10, { bold: true }),
      alignment: { horizontal: "center" },
    } satisfies CellStyle,
  };
}

type Styles = ReturnType<typeof buildStyles>;

function withBorder(base: CellStyle, override: Partial<ExcelJS.Borders>): CellStyle {
  return { ...base, border: { ...base.border, ...override } };
}

/** Medium bars of the A..J box: outer edges and the bar between UNITÁRIO and TOTAL (left of H). */
function boxed(base: CellStyle, col: number): CellStyle {
  const override: Partial<ExcelJS.Borders> = {};
  if (col === COL_ITEM || col === COL_T_MAT) override.left = MEDIUM;
  if (col === COL_T_TOT) override.right = MEDIUM;
  return withBorder(base, override);
}

/** Medium lines above and below: sub-total rows stand out from the hairlines of item rows. */
function heavy(base: CellStyle): CellStyle {
  return withBorder(base, { top: MEDIUM, bottom: MEDIUM });
}

function applyStyle(cell: ExcelJS.Cell, style: CellStyle) {
  if (style.font) cell.font = { ...style.font };
  if (style.alignment) cell.alignment = { ...style.alignment };
  if (style.border) cell.border = { ...style.border };
  if (style.fill) cell.fill = style.fill;
  if (style.numFmt) cell.numFmt = style.numFmt;
}

function writeCell(
  ws: ExcelJS.Worksheet,
  row: number,
  col: number,
  value: ExcelJS.CellValue,
  style: CellStyle,
) {
  const c = ws.getCell(row, col);
  c.value = value;
  applyStyle(c, style);
}

function writeFormula(
  ws: ExcelJS.Worksheet,
  row: number,
  col: number,
  formula: string,
  style: CellStyle,
) {
  const c = ws.getCell(row, col);
  c.value = { formula };
  applyStyle(c, style);
}

function writeBlank(ws: ExcelJS.Worksheet, row: number, col: number, style: CellStyle) {
  const c = ws.getCell(row, col);
  c.value = null;
  applyStyle(c, style);
}

/** Merge a rectangular range and apply the frame style across every cell in the merge. */
function mergeStyled(
  ws: ExcelJS.Worksheet,
  r1: number,
  c1: number,
  r2: number,
  c2: number,
  value: ExcelJS.CellValue,
  style: CellStyle,
) {
  ws.mergeCells(r1, c1, r2, c2);
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getCell(r, c);
      const border: Partial<ExcelJS.Borders> = {};
      if (r === r1 && style.border?.top) border.top = style.border.top;
      if (r === r2 && style.border?.bottom) border.bottom = style.border.bottom;
      if (c === c1 && style.border?.left) border.left = style.border.left;
      if (c === c2 && style.border?.right) border.right = style.border.right;
      applyStyle(cell, { ...style, border });
    }
  }
  ws.getCell(r1, c1).value = value;
}

function sumOfRows(col: number, rows: readonly number[]): string {
  if (rows.length === 0) return "0";
  return `SUM(${rows.map((r) => cellRef(col, r)).join(",")})`;
}

function bdiFactors(own: number): number[] {
  const factors = [own];
  for (const f of BDI_OPTIONS) {
    if (Math.abs(f - own) > 1e-9) factors.push(f);
  }
  return factors;
}

function writeHeaderBlock(ws: ExcelJS.Worksheet, st: Styles, x: SheetExport, system: string) {
  mergeStyled(ws, 1, COL_ITEM, 1, COL_T_MAT, x.title, boxed(st.title, COL_ITEM));
  mergeStyled(ws, 1, COL_T_LAB, 1, COL_T_TOT, x.date, boxed(st.date, COL_T_TOT));
  ws.getRow(1).height = 21;

  const lines = [
    system.toUpperCase(),
    "Planilha Orçamentária",
    `Cliente: ${x.client}`,
    `Obra: ${x.site}`,
    `Número Proposta: ${x.proposalNumber}`,
    `Orçamentista: ${x.estimator}`,
  ];
  for (let i = 0; i < lines.length; i++) {
    const r = 2 + i;
    const base = i === 0 ? st.bandSystem : st.band;
    writeCell(ws, r, COL_ITEM, lines[i], boxed(base, COL_ITEM));
    for (let c = COL_ITEM + 1; c <= COL_T_TOT; c++) {
      writeBlank(ws, r, c, boxed(st.band, c));
    }
    ws.getRow(r).height = 18;
  }
}

function writeColumnHeader(
  ws: ExcelJS.Worksheet,
  st: Styles,
  totals: readonly [string, string, string],
) {
  const h0 = 8;
  const h1 = 9;
  const top = withBorder(st.header, { top: MEDIUM });
  const bottom = withBorder(st.header, { bottom: MEDIUM });
  const both = withBorder(top, { bottom: MEDIUM });

  const spanCols: [number, string][] = [
    [COL_ITEM, "ITEM"],
    [COL_DESC, "DESCRIÇÃO"],
    [COL_UNIT, "UNID."],
    [COL_QTY, "QUANT."],
  ];
  for (const [c, label] of spanCols) {
    mergeStyled(ws, h0, c, h1, c, label, boxed(both, c));
  }
  mergeStyled(ws, h0, COL_U_MAT, h0, COL_U_TOT, "UNITÁRIO", top);
  mergeStyled(
    ws,
    h0,
    COL_T_MAT,
    h0,
    COL_T_TOT,
    "TOTAL",
    withBorder(boxed(top, COL_T_MAT), { right: MEDIUM }),
  );

  const subHeaders: [number, string][] = [
    [COL_U_MAT, "MATERIAL"],
    [COL_U_LAB, "M. DE OBRA"],
    [COL_U_TOT, "TOTAL"],
    [COL_T_MAT, totals[0]],
    [COL_T_LAB, totals[1]],
    [COL_T_TOT, totals[2]],
  ];
  for (const [c, label] of subHeaders) {
    writeCell(ws, h1, c, label, boxed(bottom, c));
  }
  ws.getRow(h1).height = 13.5;
}

function writeBlankRow(ws: ExcelJS.Worksheet, st: Styles, r: number) {
  for (let c = COL_ITEM; c <= COL_T_TOT; c++) {
    writeBlank(ws, r, c, boxed(st.text, c));
  }
  ws.getRow(r).height = 12.75;
}

function writeLineFormulas(ws: ExcelJS.Worksheet, st: Styles, r: number) {
  writeFormula(ws, r, COL_U_TOT, `${cellRef(COL_U_MAT, r)}+${cellRef(COL_U_LAB, r)}`, st.accBold);
  const pairs: [number, number][] = [
    [COL_T_MAT, COL_U_MAT],
    [COL_T_LAB, COL_U_LAB],
    [COL_T_TOT, COL_U_TOT],
  ];
  for (const [c, unitCol] of pairs) {
    writeFormula(
      ws,
      r,
      c,
      `ROUND(${cellRef(unitCol, r)}*${cellRef(COL_QTY, r)},2)`,
      boxed(st.accBold, c),
    );
  }
  ws.getRow(r).height = 12.75;
}

function writeSubtotalRow(
  ws: ExcelJS.Worksheet,
  st: Styles,
  r: number,
  n: number,
  first: number,
  last: number,
) {
  writeBlank(ws, r, COL_ITEM, heavy(boxed(st.center, COL_ITEM)));
  writeCell(ws, r, COL_DESC, `Sub-Total item ${n}`, heavy(st.textBold));
  for (let c = COL_UNIT; c <= COL_U_TOT; c++) {
    writeBlank(ws, r, c, heavy(st.text));
  }
  for (const c of [COL_T_MAT, COL_T_LAB, COL_T_TOT]) {
    writeFormula(
      ws,
      r,
      c,
      `SUM(${cellRef(c, first)}:${cellRef(c, last)})`,
      heavy(boxed(st.accBold, c)),
    );
  }
  ws.getRow(r).height = 12.75;
}

function setBudgetLayout(ws: ExcelJS.Worksheet) {
  const widths: [number, number][] = [
    [COL_ITEM, 5.7],
    [COL_DESC, 92.7],
    [COL_UNIT, 6.1],
    [COL_QTY, 8.7],
    [COL_U_MAT, 15.3],
    [COL_U_LAB, 15.7],
    [COL_U_TOT, 15.4],
    [COL_T_MAT, 17.0],
    [COL_T_LAB, 17.1],
    [COL_T_TOT, 17.9],
  ];
  for (const [c, w] of widths) {
    ws.getColumn(c).width = w;
  }
  ws.pageSetup = {
    orientation: "landscape",
    paperSize: 9, // A4
    scale: 75,
    margins: {
      left: 0.24,
      right: 0.31,
      top: 0.63,
      bottom: 0.2,
      header: 0.2,
      footer: 0.2,
    },
    printTitlesRow: "8:9",
  };
  ws.views = [{ state: "frozen", ySplit: 9 }];
}

function writeFooterLabel(ws: ExcelJS.Worksheet, st: Styles, r: number, label: string) {
  writeCell(ws, r, COL_DESC, label, st.footLabel);
  writeCell(ws, r, COL_UNIT, "vb", st.footUnit);
  ws.getRow(r).height = 12.75;
}

function writeFooter(
  ws: ExcelJS.Worksheet,
  st: Styles,
  sys: SystemSheet,
  totalRow: number,
  startRow: number,
): CellAt {
  let r = startRow;
  const total = (c: number) => cellRef(c, totalRow);
  let pointsCell: string | null = null;

  for (const line of sys.footer) {
    if (line.kind === "stat" || line.kind === "points") {
      writeFooterLabel(ws, st, r, line.label);
      writeCell(ws, r, COL_U_MAT, line.value, st.footNum);
      if (line.kind === "points") pointsCell = cellRef(COL_U_MAT, r);
    } else if (line.kind === "perPoint") {
      writeFooterLabel(ws, st, r, line.label);
      const formula = pointsCell
        ? `IF(${pointsCell}=0,0,ROUND(${total(COL_T_TOT)}/${pointsCell},2))`
        : "0";
      writeFormula(ws, r, COL_U_MAT, formula, st.footMoney);
    } else if (line.kind === "factor") {
      writeFooterLabel(ws, st, r, line.label);
      const baseCol =
        line.base === "material"
          ? COL_T_MAT
          : line.base === "labor"
            ? COL_T_LAB
            : line.base === "total"
              ? COL_T_TOT
              : null;
      if (baseCol !== null) {
        writeFormula(ws, r, COL_U_MAT, total(baseCol), st.footNum);
      } else {
        writeCell(ws, r, COL_U_MAT, line.value ?? 0, st.footNum);
      }
      writeCell(ws, r, COL_U_LAB, line.factor, st.footFactor);
      writeFormula(
        ws,
        r,
        COL_U_TOT,
        `ROUND(${cellRef(COL_U_MAT, r)}*${cellRef(COL_U_LAB, r)},2)`,
        st.footNum,
      );
    }
    r += 1;
  }

  const factors = bdiFactors(sys.bdi);

  if (sys.bdiLayout === "row") {
    writeFooterLabel(ws, st, r, "BDI");
    const bdiLine = r;
    r += 1;
    const vendaLine = pointsCell !== null ? r : null;
    if (vendaLine !== null) {
      writeFooterLabel(ws, st, r, "Venda");
      r += 1;
    }
    writeFooterLabel(ws, st, r, "Venda Total");
    const totalLine = r;

    for (let k = 0; k < factors.length; k++) {
      const f = factors[k];
      const c = COL_U_MAT + k;
      const chosen = k === 0;
      const pct = chosen ? st.bdiPctChosen : st.bdiPct;
      const num = chosen ? st.bdiNumChosen : st.bdiNum;
      const money = chosen ? st.bdiMoneyChosen : st.bdiMoney;

      writeCell(ws, bdiLine, c, f, pct);
      writeFormula(ws, totalLine, c, `ROUND(${total(COL_T_TOT)}*${cellRef(c, bdiLine)},2)`, money);
      if (pointsCell !== null && vendaLine !== null) {
        writeFormula(
          ws,
          vendaLine,
          c,
          `IF(${pointsCell}=0,0,ROUND(${cellRef(c, totalLine)}/${pointsCell},2))`,
          num,
        );
      }
    }
    return { row: bdiLine, col: COL_U_MAT };
  }

  if (sys.footer.length > 0) {
    r += 1;
  }

  writeCell(ws, r, COL_T_MAT, "BDI", st.footHead);
  if (pointsCell !== null) {
    writeCell(ws, r, COL_T_LAB, "VENDA", st.footHead);
  }
  writeCell(ws, r, COL_T_TOT, "TOTAL", st.footHead);
  r += 1;
  const chosenCell = { row: r, col: COL_T_MAT };

  for (let k = 0; k < factors.length; k++) {
    const f = factors[k];
    const chosen = k === 0;
    const pct = chosen ? st.bdiPctChosen : st.bdiPct;
    const money = chosen ? st.bdiMoneyChosen : st.bdiMoney;

    writeCell(ws, r, COL_T_MAT, f, pct);
    writeFormula(ws, r, COL_T_TOT, `ROUND(${total(COL_T_TOT)}*${cellRef(COL_T_MAT, r)},2)`, money);
    if (pointsCell !== null) {
      writeFormula(
        ws,
        r,
        COL_T_LAB,
        `IF(${pointsCell}=0,0,ROUND(${cellRef(COL_T_TOT, r)}/${pointsCell},2))`,
        money,
      );
    }
    ws.getRow(r).height = 15;
    r += 1;
  }
  return chosenCell;
}

interface SystemTotals {
  sheet: string;
  bdi: number;
  /** Row of the tab's TOTAL GERAL. */
  totalRow: number;
}

/** A cell by its 1-based row and column. */
export interface CellAt {
  row: number;
  col: number;
}

/**
 * Where the takeoff shows through a written sheet, for the Planilha page to edit it in place:
 * per worksheet name, the row of each item line and the cell of the tab's own BDI.
 */
export interface BudgetLinks {
  sheets: Map<string, { system: string; itemRows: Map<number, string>; bdi: CellAt }>;
}

function writeSystemSheet(
  ws: ExcelJS.Worksheet,
  st: Styles,
  x: SheetExport,
  sys: SystemSheet,
  itemRows: Map<number, string>,
): Omit<SystemTotals, "sheet"> & { bdiCell: CellAt } {
  writeHeaderBlock(ws, st, x, sys.system);
  writeColumnHeader(ws, st, ["MATERIAL", "M. DE OBRA", "TOTAL"]);
  let r = 10;
  writeBlankRow(ws, st, r);
  r += 1;
  const subtotalRows: number[] = [];

  for (let si = 0; si < sys.sections.length; si++) {
    const section = sys.sections[si];
    const n = si + 1;
    const sectionRow = r;
    writeCell(ws, r, COL_ITEM, String(n), boxed(st.center, COL_ITEM));
    writeCell(ws, r, COL_DESC, section.name, st.textBold);
    for (let c = COL_UNIT; c <= COL_T_TOT; c++) {
      writeBlank(ws, r, c, boxed(st.text, c));
    }
    ws.getRow(r).height = 12.75;
    r += 1;

    const firstItemRow = r;
    for (let ri = 0; ri < section.rows.length; ri++) {
      const row = section.rows[ri];
      writeCell(ws, r, COL_ITEM, `${n}.${ri + 1}`, boxed(st.center, COL_ITEM));
      writeCell(ws, r, COL_DESC, row.name, st.text);
      if (row.itemId) itemRows.set(r, row.itemId);
      writeCell(ws, r, COL_UNIT, row.unit, st.centerWrap);
      writeCell(ws, r, COL_QTY, row.qty, st.qty);
      writeCell(ws, r, COL_U_MAT, row.materialPrice, st.price);
      writeCell(ws, r, COL_U_LAB, row.laborPrice, st.price);
      writeLineFormulas(ws, st, r);
      r += 1;
    }

    const [first, last] =
      section.rows.length === 0 ? [sectionRow, sectionRow] : [firstItemRow, r - 1];
    writeSubtotalRow(ws, st, r, n, first, last);
    subtotalRows.push(r);
    r += 1;
    writeBlankRow(ws, st, r);
    r += 1;
  }

  // Extras: Diversos (material), Transportes and Supervisão (labour)
  const itemsSum = sumOfRows(COL_T_TOT, subtotalRows);
  const baseN = sys.sections.length;
  const diversosRow = r;
  const extras: readonly [string, boolean][] = [
    ["Diversos", true],
    ["Transportes", false],
    ["Supervisão e Projeto As Built", false],
  ];
  for (let k = 0; k < extras.length; k++) {
    const [label, isMaterial] = extras[k];
    writeCell(ws, r, COL_ITEM, String(baseN + k + 1), boxed(st.center, COL_ITEM));
    writeCell(ws, r, COL_DESC, label, st.textBold);
    writeCell(ws, r, COL_UNIT, "vb", st.center);
    writeCell(ws, r, COL_QTY, 1, st.center);
    const formula =
      k === 0 ? `ROUND((${itemsSum}*${sys.extrasPct / 100})/3,2)` : cellRef(COL_U_MAT, diversosRow);
    if (isMaterial) {
      writeFormula(ws, r, COL_U_MAT, formula, st.price);
      writeBlank(ws, r, COL_U_LAB, st.price);
    } else {
      writeBlank(ws, r, COL_U_MAT, st.price);
      writeFormula(ws, r, COL_U_LAB, formula, st.price);
    }
    writeLineFormulas(ws, st, r);
    r += 1;
  }
  const lastPricedRow = r - 1;
  writeBlankRow(ws, st, r);
  r += 1;

  // TOTAL GERAL
  const totalFormula = (c: number) =>
    `${sumOfRows(c, subtotalRows)}+SUM(${cellRef(c, diversosRow)}:${cellRef(c, lastPricedRow)})`;

  mergeStyled(ws, r, COL_ITEM, r, COL_U_TOT, "TOTAL GERAL", boxed(st.totalLabel, COL_ITEM));
  for (const c of [COL_T_MAT, COL_T_LAB]) {
    writeFormula(ws, r, c, totalFormula(c), st.totalAcc);
  }
  writeFormula(ws, r, COL_T_TOT, totalFormula(COL_T_TOT), st.totalBig);
  ws.getRow(r).height = 18.75;
  const totalRow = r;
  r += 1;

  const bdiCell = writeFooter(ws, st, sys, totalRow, r);
  setBudgetLayout(ws);
  return { bdi: sys.bdi, totalRow, bdiCell };
}

function writeResumo(
  ws: ExcelJS.Worksheet,
  st: Styles,
  x: SheetExport,
  totals: readonly SystemTotals[],
) {
  writeHeaderBlock(ws, st, x, "Resumo Geral");
  writeColumnHeader(ws, st, ["BDI", "TOTAL", "TOTAL PROPOSTA"]);
  let r = 10;
  writeBlankRow(ws, st, r);
  r += 1;

  writeCell(ws, r, COL_ITEM, "1", boxed(st.center, COL_ITEM));
  writeCell(ws, r, COL_DESC, "Resumo", st.textBold);
  for (let c = COL_UNIT; c <= COL_T_TOT; c++) {
    writeBlank(ws, r, c, boxed(st.text, c));
  }
  ws.getRow(r).height = 12.75;
  r += 1;

  const first = r;
  for (let i = 0; i < totals.length; i++) {
    const t = totals[i];
    writeCell(ws, r, COL_ITEM, `1.${i + 1}`, boxed(st.center, COL_ITEM));
    writeCell(ws, r, COL_DESC, t.sheet, st.text);
    writeCell(ws, r, COL_UNIT, "pç", st.center);
    writeCell(ws, r, COL_QTY, 1, st.qty);
    if (x.resumoLinked) {
      const tab = `'${t.sheet.replace(/'/g, "''")}'`;
      writeFormula(ws, r, COL_U_MAT, `${tab}!${cellRef(COL_T_MAT, t.totalRow)}`, st.price);
      writeFormula(ws, r, COL_U_LAB, `${tab}!${cellRef(COL_T_LAB, t.totalRow)}`, st.price);
    } else {
      writeBlank(ws, r, COL_U_MAT, st.price);
      writeBlank(ws, r, COL_U_LAB, st.price);
    }
    writeFormula(ws, r, COL_U_TOT, `${cellRef(COL_U_MAT, r)}+${cellRef(COL_U_LAB, r)}`, st.accBold);
    writeCell(ws, r, COL_T_MAT, t.bdi, boxed(st.factorBold, COL_T_MAT));
    writeFormula(
      ws,
      r,
      COL_T_LAB,
      `ROUND(${cellRef(COL_T_MAT, r)}*${cellRef(COL_U_TOT, r)},2)`,
      st.accBold,
    );
    writeFormula(ws, r, COL_T_TOT, cellRef(COL_T_LAB, r), boxed(st.accBold, COL_T_TOT));
    ws.getRow(r).height = 12.75;
    r += 1;
  }

  const last = Math.max(r - 1, first);
  writeBlankRow(ws, st, r);
  r += 1;

  mergeStyled(ws, r, COL_ITEM, r, COL_QTY, "TOTAL", boxed(st.totalLabel, COL_ITEM));
  for (const c of [COL_U_MAT, COL_U_LAB, COL_U_TOT, COL_T_LAB, COL_T_TOT]) {
    writeFormula(
      ws,
      r,
      c,
      `SUM(${cellRef(c, first)}:${cellRef(c, last)})`,
      c === COL_T_TOT ? st.totalBig : st.totalAcc,
    );
  }
  writeFormula(
    ws,
    r,
    COL_T_MAT,
    `IF(${cellRef(COL_U_TOT, r)}=0,0,${cellRef(COL_T_LAB, r)}/${cellRef(COL_U_TOT, r)})`,
    { ...st.totalAcc, numFmt: FMT_FACTOR },
  );
  ws.getRow(r).height = 18.75;
  const totalRow = r;
  r += 1;

  writeCell(ws, r, COL_U_LAB, "BDI", st.footHead);
  writeCell(ws, r, COL_U_TOT, "TOTAL", st.footHead);
  r += 1;
  for (const f of [...BDI_OPTIONS, 1.55]) {
    writeCell(ws, r, COL_U_LAB, f, st.bdiPct);
    writeFormula(
      ws,
      r,
      COL_U_TOT,
      `ROUND(${cellRef(COL_U_TOT, totalRow)}*${cellRef(COL_U_LAB, r)},2)`,
      st.bdiMoney,
    );
    ws.getRow(r).height = 15;
    r += 1;
  }

  setBudgetLayout(ws);
}

/**
 * The Planilha Orçamentária workbook in memory: what `buildBudgetWorkbook` writes, and what the
 * Planilha page draws (`xlsxPreview/sheetView.ts`). With `links`, also notes where each item
 * line and each tab's BDI landed, so the page can edit them.
 */
export function createBudgetWorkbook(sheet: SheetExport, links?: BudgetLinks): ExcelJS.Workbook {
  const st = buildStyles();
  const wb = new ExcelJS.Workbook();
  wb.creator = "RLP Takeoff";

  const taken: string[] = [];
  let resumoWs: ExcelJS.Worksheet | null = null;
  if (sheet.resumo) {
    taken.push("Resumo");
    resumoWs = wb.addWorksheet("Resumo");
  }

  const totals: SystemTotals[] = [];
  for (const sys of sheet.sheets) {
    const name = sanitizeSheetName(sys.system, taken);
    taken.push(name);
    const ws = wb.addWorksheet(name);
    const itemRows = new Map<number, string>();
    const { bdiCell, ...t } = writeSystemSheet(ws, st, sheet, sys, itemRows);
    totals.push({ sheet: name, ...t });
    links?.sheets.set(name, { system: sys.system, itemRows, bdi: bdiCell });
  }

  if (resumoWs) {
    writeResumo(resumoWs, st, sheet, totals);
  }
  return wb;
}

/** Build the Planilha Orçamentária `.xlsx` workbook as bytes for browser download or tests. */
export async function buildBudgetWorkbook(sheet: SheetExport): Promise<Uint8Array> {
  const out = await createBudgetWorkbook(sheet).xlsx.writeBuffer();
  return new Uint8Array(out as ArrayBuffer);
}
