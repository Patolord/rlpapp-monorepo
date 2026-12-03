/**
 * The company's budget workbook ("Planilha Orçamentária") read back as a reference for the eval:
 * what a person budgeted for a job, tab by tab, to score an agent's takeoff of the same drawings
 * against (budgetCompare.ts). Pure: the cells come in as plain rows (scripts/readWorkbook.ts
 * reads the file).
 *
 * A tab is a discipline. Under a header row (ITEM | DESCRIÇÃO | UNID. | QUANT. | UNITÁRIO… |
 * TOTAL…) come sections ("1 | 2º Subsolo") and their lines ("1.1 | Exaustor … | pç | 2 | …"),
 * then the money rows that are no takeoff (Sub-Total, Diversos, Transportes, Supervisão, mão de
 * obra, BDI). The "Resumo" tab adds up the tabs of the proposal: a tab it does not point at is
 * an alternative the estimator kept beside it, and a hidden one is left over from the template.
 */
import { foldName } from "../text";

/** A worksheet as plain cells: text, numbers, or "" where there is nothing. */
export interface WorkbookSheet {
  name: string;
  rows: unknown[][];
  hidden?: boolean;
  /** Names of the sheets its formulas point at (what a "Resumo" adds up). */
  refs?: string[];
}

export interface BudgetRow {
  description: string;
  /** As written, folded: "pc", "mt", "kg", "cj", "vb"… */
  unit: string;
  qty: number;
  /** Unit prices, when the tab has the columns. */
  material?: number;
  labor?: number;
}

export interface BudgetSection {
  name: string;
  rows: BudgetRow[];
}

export interface BudgetTab {
  name: string;
  /** The proposal's summary adds this tab up (true too when the workbook has no summary). */
  inSummary: boolean;
  sections: BudgetSection[];
}

export interface BudgetReference {
  tabs: BudgetTab[];
  /** Sheets left out, and why. */
  left: { sheet: string; why: "resumo" | "hidden" | "no header" | "no lines" }[];
}

const fold = (v: unknown): string =>
  foldName(String(v ?? ""))
    .replace(/\s+/g, " ")
    .trim();

const text = (v: unknown): string =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim();

/** Sections and rows that are money on top of the takeoff, not something read off a drawing. */
const NOT_TAKEOFF =
  /^(diversos|transportes?|supervisao|mao de obra|bdi|impostos|despesas|administracao|projeto as built|canteiro)/;
const TOTAL_ROW = /^(sub-?\s?total|total)\b/;
const GRAND_TOTAL = /^total geral/;
const SUMMARY_TAB = /^resumo\b/;

interface Header {
  row: number;
  item: number;
  description: number;
  unit: number;
  qty: number;
  material: number;
  labor: number;
}

/** How far down a tab its header row may be. */
const HEADER_WITHIN = 60;

function findHeader(rows: unknown[][]): Header | null {
  for (let r = 0; r < Math.min(rows.length, HEADER_WITHIN); r++) {
    const cells = (rows[r] ?? []).map(fold);
    const description = cells.findIndex((c) => c.startsWith("descri"));
    const unit = cells.findIndex((c) => c.startsWith("unid"));
    const qty = cells.findIndex((c) => c.startsWith("quant"));
    // the item numbers are in the column before the description, whatever its header says: a
    // tab someone typed over "ITEM" in is still a budget tab
    const named = cells.indexOf("item");
    const item = named >= 0 ? named : description - 1;
    if (item < 0 || description <= item || qty <= description) continue;
    if (named < 0 && unit < 0) continue;
    // the unit prices sit under "UNITÁRIO", named on the row below: the first of each after QUANT.
    const below = (rows[r + 1] ?? []).map(fold);
    const after = (test: (c: string) => boolean) => below.findIndex((c, i) => i > qty && test(c));
    return {
      row: r,
      item,
      description,
      unit,
      qty,
      material: after((c) => c.startsWith("material")),
      labor: after((c) => c.startsWith("m. de obra") || c.startsWith("mao de obra")),
    };
  }
  return null;
}

const price = (row: unknown[], col: number): number | undefined => {
  const v = col >= 0 ? row[col] : undefined;
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
};

function parseTab(sheet: WorkbookSheet, header: Header): BudgetSection[] {
  const sections: BudgetSection[] = [];
  let section: BudgetSection | null = null;
  /** Inside a section that is not takeoff (Diversos, Mão de obra…). */
  let off = false;
  for (let r = header.row + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    const item = text(row[header.item]);
    const description = text(row[header.description]);
    if (!item && !description) continue;
    const folded = fold(description);
    if (GRAND_TOTAL.test(folded) || GRAND_TOTAL.test(fold(item))) break;
    if (TOTAL_ROW.test(folded) || TOTAL_ROW.test(fold(item))) continue;
    const qty = row[header.qty];
    const isLine = typeof qty === "number" && qty > 0 && description !== "";
    if (!isLine) {
      // a title: "1 | 2º Subsolo"
      if (description && /^\d+$/.test(item)) {
        off = NOT_TAKEOFF.test(folded);
        section = off ? null : { name: description, rows: [] };
        if (section) sections.push(section);
      }
      continue;
    }
    if (off || NOT_TAKEOFF.test(folded)) continue;
    if (!section) {
      section = { name: "", rows: [] };
      sections.push(section);
    }
    const material = price(row, header.material);
    const labor = price(row, header.labor);
    section.rows.push({
      description,
      unit: header.unit >= 0 ? fold(row[header.unit]) : "",
      qty,
      ...(material !== undefined ? { material } : {}),
      ...(labor !== undefined ? { labor } : {}),
    });
  }
  return sections.filter((s) => s.rows.length > 0);
}

/** The takeoff lines of a budget workbook, tab by tab. */
export function parseBudgetWorkbook(sheets: readonly WorkbookSheet[]): BudgetReference {
  const summaries = sheets.filter((s) => SUMMARY_TAB.test(fold(s.name)) && !s.hidden);
  // several summaries are revisions of the proposal: any of them makes a tab part of it
  const summed = new Set(summaries.flatMap((s) => s.refs ?? []).map(fold));
  const tabs: BudgetTab[] = [];
  const left: BudgetReference["left"] = [];
  for (const sheet of sheets) {
    if (SUMMARY_TAB.test(fold(sheet.name))) {
      left.push({ sheet: sheet.name, why: "resumo" });
      continue;
    }
    if (sheet.hidden) {
      left.push({ sheet: sheet.name, why: "hidden" });
      continue;
    }
    const header = findHeader(sheet.rows);
    if (!header) {
      left.push({ sheet: sheet.name, why: "no header" });
      continue;
    }
    const sections = parseTab(sheet, header);
    if (sections.length === 0) {
      left.push({ sheet: sheet.name, why: "no lines" });
      continue;
    }
    tabs.push({
      name: sheet.name.replace(/\s+/g, " ").trim(),
      inSummary: summed.size === 0 || summed.has(fold(sheet.name)),
      sections,
    });
  }
  return { tabs, left };
}
