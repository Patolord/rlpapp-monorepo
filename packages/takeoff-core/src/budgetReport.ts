/**
 * The budget of a takeoff as data, for whoever has no editor (an outside agent): the tabs,
 * sections and lines the Excel prints, with the totals its formulas give, and what is still open.
 */
import { locationIdOf, measurementQty, NO_LOCATION, pageScale, round2 } from "./quantities";
import type { Project } from "./types";
import { buildSheetExport, defaultXlsxOptions, type XlsxExportOptions } from "./xlsxExport";

/** A quote older than this is worth asking again (the company's price reference uses the same). */
const STALE_PRICE_DAYS = 90;
const DAY_MS = 86_400_000;

export interface BudgetRow {
  itemId: string;
  name: string;
  unit: string;
  qty: number;
  materialPrice: number;
  laborPrice: number;
  material: number;
  labor: number;
  total: number;
}

export interface BudgetSection {
  name: string;
  total: number;
  rows: BudgetRow[];
}

export interface BudgetTab {
  name: string;
  material: number;
  labor: number;
  /** Diversos + Transportes + Supervisão. */
  extras: number;
  /** TOTAL GERAL. */
  totalGeral: number;
  bdi: number;
  /** TOTAL GERAL × BDI. */
  proposal: number;
  sections: BudgetSection[];
}

export type OpenDecisionKind =
  | "question"
  | "no_scale"
  | "no_price"
  | "no_material_price"
  | "no_labor_price"
  | "stale_price"
  | "off_catalog"
  | "typed_quantity"
  | "no_room"
  | "unreviewed";

/** One thing a person still has to decide, in Portuguese, with the lines it is about. */
export interface OpenDecision {
  kind: OpenDecisionKind;
  message: string;
  lines: string[];
}

export interface BudgetReport {
  tabs: BudgetTab[];
  totalGeral: number;
  proposal: number;
  openDecisions: OpenDecision[];
}

/** The tabs of the budget with their totals, computed row by row as the workbook's formulas do. */
export function budgetTabs(
  project: Project,
  options: XlsxExportOptions = defaultXlsxOptions(project),
): BudgetTab[] {
  return buildSheetExport(project, options).sheets.map((sheet) => {
    const sections = sheet.sections.map((section) => {
      const rows = section.rows.map((r): BudgetRow => {
        const material = round2(r.materialPrice * r.qty);
        const labor = round2(r.laborPrice * r.qty);
        return {
          itemId: r.itemId ?? "",
          name: r.name,
          unit: r.unit,
          qty: r.qty,
          materialPrice: r.materialPrice,
          laborPrice: r.laborPrice,
          material,
          labor,
          total: round2(material + labor),
        };
      });
      return { name: section.name, total: round2(rows.reduce((s, r) => s + r.total, 0)), rows };
    });
    const all = sections.flatMap((s) => s.rows);
    const material = round2(all.reduce((s, r) => s + r.material, 0));
    const labor = round2(all.reduce((s, r) => s + r.labor, 0));
    const extras = round2(round2(((material + labor) * (sheet.extrasPct / 100)) / 3) * 3);
    const totalGeral = round2(material + labor + extras);
    return {
      name: sheet.system,
      material,
      labor,
      extras,
      totalGeral,
      bdi: sheet.bdi,
      proposal: round2(totalGeral * sheet.bdi),
      sections,
    };
  });
}

/** What is still open in a takeoff, the most serious first. */
export function openDecisions(project: Project, now: number): OpenDecision[] {
  const out: OpenDecision[] = [];
  const names = new Map(project.items.map((i) => [i.id, i.name]));
  const add = (kind: OpenDecisionKind, lines: Iterable<string>, message: string) => {
    const list = [...new Set(lines)];
    if (list.length > 0) out.push({ kind, message, lines: list });
  };

  for (const q of project.agentQuestions ?? []) {
    if (q.answeredAt !== undefined) continue;
    const about = q.itemId ? names.get(q.itemId) : undefined;
    out.push({
      kind: "question",
      message: q.assumption ? `${q.text} Considerado por enquanto: ${q.assumption}` : q.text,
      lines: about ? [about] : [],
    });
  }

  // a line with nothing on it costs nothing yet: only the ones with a quantity are asked about
  const withQty = new Set<string>();
  for (const tab of budgetTabs(project)) {
    for (const s of tab.sections) for (const r of s.rows) if (r.qty > 0) withQty.add(r.itemId);
  }
  const used = project.items.filter((i) => withQty.has(i.id));
  const namesOf = (test: (i: (typeof used)[number]) => boolean) =>
    used.filter(test).map((i) => i.name);

  const kinds = new Map(project.items.filter((i) => !i.derived).map((i) => [i.id, i.kind]));
  const unscaled: string[] = [];
  const roomless: string[] = [];
  for (const m of project.measurements) {
    const kind = kinds.get(m.itemId);
    if (!kind) continue;
    const name = names.get(m.itemId) ?? "";
    if (measurementQty(m, kind, pageScale(project, m.drawingId, m.page)) === null) {
      unscaled.push(name);
    }
    if (project.locations.length > 0 && locationIdOf(project, m, kind) === NO_LOCATION) {
      roomless.push(name);
    }
  }
  add(
    "no_scale",
    unscaled,
    "Há marcações em página sem escala: elas ainda não entram nas quantidades.",
  );
  add(
    "no_price",
    namesOf((i) => !i.derived && i.materialPrice <= 0 && i.laborPrice <= 0),
    "Linhas sem nenhum preço: entram no orçamento valendo zero.",
  );
  add(
    "no_material_price",
    namesOf((i) => !i.derived && i.materialPrice <= 0 && i.laborPrice > 0),
    "Linhas só com mão de obra, sem preço de material.",
  );
  add(
    "no_labor_price",
    namesOf((i) => !i.derived && i.materialPrice > 0 && i.laborPrice <= 0),
    "Linhas só com material, sem preço de mão de obra.",
  );
  add(
    "stale_price",
    namesOf((i) => i.priceDate !== undefined && now - i.priceDate > STALE_PRICE_DAYS * DAY_MS),
    `Linhas com preço de mais de ${STALE_PRICE_DAYS} dias.`,
  );
  add(
    "off_catalog",
    namesOf((i) => i.byAgent === true && !i.derived && !i.catalogId),
    "Linhas criadas pelo agente fora do catálogo da empresa.",
  );
  add(
    "typed_quantity",
    namesOf((i) => i.byAgent === true && !i.derived && !!i.manualQty),
    "Quantidades informadas pelo agente sem marcação na planta.",
  );
  add("no_room", roomless, "Marcações sem ambiente: saem na seção Sem local.");

  const pending =
    [...project.measurements, ...project.zones].filter((x) => x.ai === "suggested").length +
    (project.aiProposals?.length ?? 0);
  if (pending > 0) {
    out.push({
      kind: "unreviewed",
      message: `${pending} ${pending === 1 ? "sugestão espera" : "sugestões esperam"} revisão no Takeoff Web; já estão nas quantidades.`,
      lines: [],
    });
  }
  return out;
}

export function budgetReport(
  project: Project,
  now: number,
  options: XlsxExportOptions = defaultXlsxOptions(project),
): BudgetReport {
  const tabs = budgetTabs(project, options);
  return {
    tabs,
    totalGeral: round2(tabs.reduce((s, t) => s + t.totalGeral, 0)),
    proposal: round2(tabs.reduce((s, t) => s + t.proposal, 0)),
    openDecisions: openDecisions(project, now),
  };
}

/** What one line adds up to on a tab, priced as the budget prices it. */
export function lineTotals(
  tabs: readonly BudgetTab[],
  itemId: string,
): { qty: number; unit: string; total: number } | null {
  const rows = tabs
    .flatMap((t) => t.sections.flatMap((s) => s.rows))
    .filter((r) => r.itemId === itemId);
  if (rows.length === 0) return null;
  return {
    qty: round2(rows.reduce((s, r) => s + r.qty, 0)),
    unit: rows[0].unit,
    total: round2(rows.reduce((s, r) => s + r.total, 0)),
  };
}
