/**
 * The duct takeoffs of a job as a reference for the eval. The estimator's "Levantamento Dutos
 * Conforme Norma NBR 16401" workbook is the one the app fills (ductSheet.ts `fillDuctWorkbook`),
 * so this reads it back the way that writes it: the parameters on "Principal" and one run per
 * row of "Levantamento dutos". The kilos of both sides come from the app's own bill (`ductBill`)
 * with the workbook's sheet weights, so a difference is a difference in what was measured. A
 * workbook the estimator changed by hand (a gauge forced for the whole network, black sheet) no
 * longer weighs what this reading does: the report says which ones.
 */
import {
  billTotals,
  DEFAULT_DUCT_SETTINGS,
  type DuctFlange,
  type DuctInner,
  type DuctInsulation,
  type DuctNorma,
  type DuctRun,
  type DuctSettings,
  ductBill,
  GAUGES,
  type GaugeWeights,
} from "@rlpapp/shared/engenharia/ducts";
import { normalizeDiscipline } from "../catalog";
import { ductNetworks, ductRuns } from "../ductItems";
import { foldName } from "../text";
import type { Project } from "../types";
import type { WorkbookSheet } from "./budgetWorkbook";

export interface DuctReference {
  /** "Sistema" of the workbook (PRESSURIZAÇÃO, Tomada de Ar…), else the name it was given. */
  system: string;
  settings: DuctSettings;
  runs: DuctRun[];
  /** Sheet weight per gauge (kg/m²) as this workbook has it on "Calculos"; null when not found. */
  weights: GaugeWeights | null;
  /** The total the workbook itself shows, to check this reading against. */
  workbookKg: number | null;
}

/** Rows of "Levantamento dutos": the first run and how many the template has (ductSheet.ts). */
const FIRST_ROW = 13;
const MAX_ROWS = 289;

const fold = (v: unknown) =>
  foldName(String(v ?? ""))
    .replace(/\s+/g, " ")
    .trim();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** Cell by its spreadsheet address parts: column letter index (A = 1) and row. */
const cell = (sheet: WorkbookSheet, col: number, row: number): unknown =>
  sheet.rows[row - 1]?.[col - 1] ?? "";
/** The letter an option cell starts with: "P = Placa lã vidro" → "P". */
const letter = (v: unknown) =>
  String(v ?? "")
    .trim()
    .charAt(0)
    .toUpperCase();
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(letter(v)) ? (letter(v) as T) : fallback;

/**
 * The table at the top of "Calculos": gauge in column B, kg/m² in column C. Each workbook carries
 * its own, and a company edits it, so the kilos are only the workbook's with these.
 */
function sheetWeights(sheets: readonly WorkbookSheet[]): GaugeWeights | null {
  const calc = sheets.find((s) => fold(s.name) === "calculos");
  if (!calc) return null;
  const bare = (v: unknown) => String(v ?? "").replace(/\s/g, "");
  const known = new Map<string, string>(GAUGES.map((g) => [bare(g.name), g.name]));
  const weights: GaugeWeights = {};
  for (let row = 1; row <= 12; row++) {
    const gauge = known.get(bare(cell(calc, 2, row)));
    const kgm2 = num(cell(calc, 3, row));
    if (gauge && kgm2 !== null && kgm2 > 0) weights[gauge] = kgm2;
  }
  return Object.keys(weights).length > 0 ? weights : null;
}

/** A duct workbook's runs and parameters; null when the sheets are not that workbook's. */
export function parseDuctWorkbook(
  sheets: readonly WorkbookSheet[],
  name = "",
): DuctReference | null {
  const principal = sheets.find((s) => fold(s.name) === "principal");
  const lev = sheets.find((s) => fold(s.name) === "levantamento dutos");
  if (!principal || !lev) return null;
  const norma = num(cell(principal, 7, 12));
  const settings: DuctSettings = {
    ...DEFAULT_DUCT_SETTINGS,
    norma: norma === 1 || norma === 2 || norma === 3 ? (norma as DuctNorma) : 1,
    insulThickness: num(cell(lev, 5, 12)) ?? DEFAULT_DUCT_SETTINGS.insulThickness,
    flangeSpacing: num(cell(lev, 7, 12)) ?? DEFAULT_DUCT_SETTINGS.flangeSpacing,
    rechapThickness: num(cell(lev, 8, 12)) ?? DEFAULT_DUCT_SETTINGS.rechapThickness,
    sheetSlackPct: num(cell(principal, 7, 16)),
    insulSlackPct: num(cell(principal, 7, 20)) ?? DEFAULT_DUCT_SETTINGS.insulSlackPct,
    supportsPct: num(cell(principal, 7, 24)) ?? DEFAULT_DUCT_SETTINGS.supportsPct,
  };
  const runs: DuctRun[] = [];
  for (let row = FIRST_ROW; row < FIRST_ROW + MAX_ROWS; row++) {
    const a = num(cell(lev, 2, row));
    const b = num(cell(lev, 3, row));
    const length = num(cell(lev, 4, row));
    if (!a || !b || !length || a <= 0 || b <= 0 || length <= 0) continue;
    const rechapeado = letter(cell(lev, 8, row)) === "S";
    const tag = String(cell(lev, 1, row) ?? "").trim();
    runs.push({
      spec: {
        a: Math.max(a, b),
        b: Math.min(a, b),
        insulation: oneOf<DuctInsulation>(cell(lev, 5, row), ["S", "L", "I", "P", "T"], "S"),
        inner: oneOf<DuctInner>(cell(lev, 6, row), ["S", "B", "F"], "S"),
        flange: oneOf<DuctFlange>(cell(lev, 7, row), ["S", "P", "C"], "P"),
        rechapeado,
        paintRechap: rechapeado && letter(cell(lev, 9, row)) === "S",
      },
      length,
      ...(tag ? { tag } : {}),
    });
  }
  // the total of the workbook: the number beside "kg" on "Principal"
  let workbookKg: number | null = null;
  for (const row of principal.rows) {
    const at = (row ?? []).findIndex((c) => fold(c) === "kg");
    if (at > 0 && num(row[at - 1]) !== null) {
      workbookKg = num(row[at - 1]);
      break;
    }
  }
  const system = String(cell(principal, 4, 8) ?? "").trim() || name;
  return { system, settings, runs, weights: sheetWeights(sheets), workbookKg };
}

export interface DuctGroupRow {
  /** The discipline both sides are put under (normalizeDiscipline of the system's name). */
  discipline: string;
  referenceSystems: string[];
  candidateNetworks: string[];
  referenceKg: number;
  candidateKg: number;
  referenceM: number;
  candidateM: number;
}

export interface DuctSizeRow {
  /** "100×63": larger side × smaller side, cm. */
  size: string;
  referenceM: number;
  candidateM: number;
}

export interface DuctsReport {
  referenceKg: number;
  candidateKg: number;
  /** Signed, relative to the reference; null when the reference has no duct. */
  kgError: number | null;
  referenceM: number;
  candidateM: number;
  /** Metres of the reference found by the takeoff in the same section size, 0..1. */
  sizesFound: number | null;
  /** Metres of the takeoff that are in a size and amount the reference has, 0..1. */
  sizesRight: number | null;
  groups: DuctGroupRow[];
  sizes: DuctSizeRow[];
  /** This reading of each workbook next to the total the workbook itself shows. */
  workbooks: { system: string; runs: number; kg: number; workbookKg: number | null }[];
}

const kgOf = (runs: DuctRun[], settings: DuctSettings, weights?: GaugeWeights | null) =>
  billTotals(ductBill(runs, settings, weights ?? undefined), () => 0).kg;
const metres = (runs: readonly DuctRun[]) => runs.reduce((s, r) => s + r.length, 0);
const sizeKey = (r: DuctRun) => `${Math.max(r.spec.a, r.spec.b)}×${Math.min(r.spec.a, r.spec.b)}`;
const disciplineOf = (system: string) =>
  normalizeDiscipline(system) ?? (system.trim() || "(sem disciplina)");

export function compareDucts(refs: readonly DuctReference[], candidate: Project): DuctsReport {
  const settings = candidate.duct ?? DEFAULT_DUCT_SETTINGS;
  // the takeoff is weighed with the workbooks' sheet weights, so a difference in kilos is a
  // difference in what was measured and not in the table each side weighs with
  const weights = refs.find((r) => r.weights)?.weights;
  const candRuns = ductRuns(candidate);
  const networks = new Map(ductNetworks(candidate).map((n) => [n.id, n]));
  const groups = new Map<string, DuctGroupRow>();
  const group = (discipline: string) => {
    const g = groups.get(discipline) ?? {
      discipline,
      referenceSystems: [],
      candidateNetworks: [],
      referenceKg: 0,
      candidateKg: 0,
      referenceM: 0,
      candidateM: 0,
    };
    groups.set(discipline, g);
    return g;
  };
  const workbooks: DuctsReport["workbooks"] = [];
  for (const ref of refs) {
    const kg = kgOf(ref.runs, ref.settings, ref.weights);
    workbooks.push({ system: ref.system, runs: ref.runs.length, kg, workbookKg: ref.workbookKg });
    const g = group(disciplineOf(ref.system));
    g.referenceSystems.push(ref.system);
    g.referenceKg += kg;
    g.referenceM += metres(ref.runs);
  }
  // a network's kilos are its own bill: the sheet allowance depends on each network's weight
  const byNetwork = new Map<string, DuctRun[]>();
  for (const r of candRuns) {
    byNetwork.set(r.network ?? "", [...(byNetwork.get(r.network ?? "") ?? []), r]);
  }
  for (const [id, runs] of byNetwork) {
    const network = networks.get(id);
    const g = group(disciplineOf(network?.system || candidate.system || ""));
    g.candidateNetworks.push(network?.name ?? "(sem rede)");
    g.candidateKg += kgOf(runs, settings, weights);
    g.candidateM += metres(runs);
  }

  const sizes = new Map<string, DuctSizeRow>();
  const size = (key: string) => {
    const s = sizes.get(key) ?? { size: key, referenceM: 0, candidateM: 0 };
    sizes.set(key, s);
    return s;
  };
  for (const ref of refs) for (const r of ref.runs) size(sizeKey(r)).referenceM += r.length;
  for (const r of candRuns) size(sizeKey(r)).candidateM += r.length;
  const rows = [...sizes.values()].sort(
    (a, b) => b.referenceM + b.candidateM - (a.referenceM + a.candidateM),
  );
  const shared = rows.reduce((s, r) => s + Math.min(r.referenceM, r.candidateM), 0);

  const all = [...groups.values()].sort((a, b) => b.referenceKg - a.referenceKg);
  const referenceKg = all.reduce((s, g) => s + g.referenceKg, 0);
  const candidateKg = all.reduce((s, g) => s + g.candidateKg, 0);
  const referenceM = all.reduce((s, g) => s + g.referenceM, 0);
  const candidateM = all.reduce((s, g) => s + g.candidateM, 0);
  return {
    referenceKg,
    candidateKg,
    kgError: referenceKg > 0 ? (candidateKg - referenceKg) / referenceKg : null,
    referenceM,
    candidateM,
    sizesFound: referenceM > 0 ? shared / referenceM : null,
    sizesRight: candidateM > 0 ? shared / candidateM : null,
    groups: all,
    sizes: rows,
    workbooks,
  };
}
