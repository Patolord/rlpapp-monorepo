/**
 * An agent's takeoff scored against the budget a person made for the same job (the company's
 * workbook, budgetWorkbook.ts). There are no marks to compare, as there are against a reference
 * takeoff (compare.ts): only what ends up in the budget, line by line, and how much of each.
 * So the numbers here say whether the agent found what the estimator budgeted and in the
 * estimator's quantities, not whether each mark is in the right place.
 *
 * The estimator's workbook is not the truth to the unit: someone rounds a length up, adds a
 * spare, leaves a line out. Read the scores as "how close to what the company would have sent",
 * and the lists under them as the place to look.
 */
import { normalizeDiscipline } from "../catalog";
import { systemSheets } from "../quantities";
import { foldName } from "../text";
import type { Project } from "../types";
import { brandOf, DEFAULT_VRF_SETTINGS, LABOR_ROW, SEED_BRANDS, vrfBill } from "../vrf";
import { DEFAULT_SYSTEM_HP, vrfRunsBySystem } from "../vrfItems";
import {
  type LineFeatures,
  lineFeatures,
  lineSimilarity,
  MATCH_SCORE,
  type UnitClass,
  unitClass,
} from "./budgetLines";
import type { BudgetReference } from "./budgetWorkbook";
import { pairUp, type Rates, rates } from "./match";

/** One thing of the budget, its quantity added up over every section and tab it is in. */
export interface BudgetLine {
  description: string;
  unit: string;
  qty: number;
  /** Quantity per tab (discipline). */
  tabs: Record<string, number>;
  /** Material and labour of the line at its own prices, when it has prices. */
  value: number | null;
}

export interface BudgetMatch {
  reference: BudgetLine;
  /** The takeoff's lines that are this one: usually one, more when the agent split it. */
  candidate: BudgetLine[];
  candidateQty: number;
  /** Signed, relative to the reference: +0.1 = 10 % more than the estimator. */
  error: number;
  /** min / max of the two quantities, 0..1. */
  agreement: number;
  /** How alike the descriptions are (the best of the candidate's lines). */
  score: number;
}

export interface BudgetGroupScore {
  lines: number;
  matched: number;
  /** Mean agreement over the reference's lines, a missed line counting 0. */
  coverage: number | null;
  /** The same with each line weighing its value in the reference; null without prices. */
  valueCoverage: number | null;
}

export interface BudgetReport {
  /** What of the workbook was scored. */
  reference: {
    tabs: string[];
    /** Tabs the proposal's summary does not add up, left out unless asked for. */
    tabsOutside: string[];
    lines: number;
    /**
     * Money for something no drawing counts, listed and not scored: "vb" lines, and the
     * equipment of a discipline budgeted as one set ("Equipamentos VRF | cj | 1").
     */
    lumps: BudgetLine[];
    /** "Rede de dutos | cj | 1" lines: what is in them is scored by the duct takeoffs. */
    ductNetworks: BudgetLine[];
    value: number | null;
  };
  /** The takeoff's duct networks (1 cj each), left out of the lines for the same reason. */
  candidateDuctNetworks: BudgetLine[];
  /** Lines found, missed and extra, by count. */
  lines: Rates & { matched: number; missed: number; extra: number };
  overall: BudgetGroupScore;
  /** Matched lines whose quantity is within `tolerance` of the reference's. */
  within: { tolerance: number; lines: number };
  byClass: Partial<Record<UnitClass, BudgetGroupScore>>;
  byTab: ({ tab: string } & BudgetGroupScore)[];
  /** Over the matched lines, the mean share of quantity on the reference's discipline. */
  tabsRight: number | null;
  matched: BudgetMatch[];
  missed: BudgetLine[];
  extra: BudgetLine[];
}

export interface BudgetCompareOptions {
  /** Score every tab with lines, also the ones outside the proposal's summary. */
  allTabs?: boolean;
  /** How far a quantity may be from the reference's and still count as right (default 10 %). */
  tolerance?: number;
}

export const DEFAULT_QTY_TOLERANCE = 0.1;
/** A line left over joins a pair already made when it is this alike to the other side. */
const MERGE_SCORE = 0.7;

const add = (into: Record<string, number>, key: string, v: number) => {
  into[key] = (into[key] ?? 0) + v;
};

/** The reference's lines: the same description and kind of unit added up over the workbook. */
export function referenceLines(ref: BudgetReference, allTabs = false): BudgetLine[] {
  const lines = new Map<string, BudgetLine>();
  for (const tab of ref.tabs) {
    if (!tab.inSummary && !allTabs) continue;
    for (const section of tab.sections) {
      for (const row of section.rows) {
        const key = `${foldName(row.description).replace(/\s+/g, " ")}|${unitClass(row.unit)}`;
        const line = lines.get(key) ?? {
          description: row.description,
          unit: row.unit,
          qty: 0,
          tabs: {},
          value: null,
        };
        line.qty += row.qty;
        add(line.tabs, tab.name, row.qty);
        if (row.material !== undefined || row.labor !== undefined) {
          line.value = (line.value ?? 0) + row.qty * ((row.material ?? 0) + (row.labor ?? 0));
        }
        lines.set(key, line);
      }
    }
  }
  return [...lines.values()];
}

/**
 * What the VRF sets of the takeoff hold, line by line. The app's budget lists a system as one
 * set ("VRF … | cj | 1") and its bill in a workbook of its own; an estimator's budget lists the
 * copper, the insulation, the cables and the boxes one by one, beside the sets. So the bill of
 * every set joins the takeoff's lines, added up per material over the systems and without a
 * value (the set's line carries it). The sizes come from the factory tables of the brand: a
 * table the company edited in its catalog is not read here.
 */
function vrfSetLines(project: Project): BudgetLine[] {
  const lines = new Map<string, BudgetLine>();
  const runs = vrfRunsBySystem(project);
  for (const sheet of systemSheets(project)) {
    for (const section of sheet.sections) {
      for (const row of section.rows) {
        const item = row.item;
        if (item.derived !== "vrf" || !(row.qty > 0)) continue;
        const bill = vrfBill(
          runs.get(item.id) ?? [],
          brandOf(SEED_BRANDS, item.vrf?.brand),
          item.vrf?.hp ?? DEFAULT_SYSTEM_HP,
          project.vrfSettings ?? DEFAULT_VRF_SETTINGS,
        );
        for (const part of bill.rows) {
          if (part.name === LABOR_ROW || !(part.qty > 0)) continue;
          const line = lines.get(part.name) ?? {
            description: part.name,
            unit: part.unit,
            qty: 0,
            tabs: {},
            value: null,
          };
          line.qty += part.qty * row.qty;
          add(line.tabs, sheet.system, part.qty * row.qty);
          lines.set(part.name, line);
        }
      }
    }
  }
  return [...lines.values()];
}

/**
 * The takeoff's budget lines, as its workbook would list them, added up per item, and then
 * the materials inside its VRF sets (vrfSetLines); `ducts` picks the duct networks instead of
 * everything else.
 */
export function candidateLines(project: Project, ducts = false): BudgetLine[] {
  const lines = new Map<string, BudgetLine>();
  for (const sheet of systemSheets(project)) {
    for (const section of sheet.sections) {
      for (const row of section.rows) {
        if (!(row.qty > 0) || (row.item.derived === "duct") !== ducts) continue;
        const line = lines.get(row.item.id) ?? {
          description: row.item.name,
          unit: row.unit,
          qty: 0,
          tabs: {},
          value: null,
        };
        line.qty += row.qty;
        add(line.tabs, sheet.system, row.qty);
        const unitPrice = row.item.materialPrice + row.item.laborPrice;
        if (unitPrice > 0) line.value = (line.value ?? 0) + row.qty * unitPrice;
        lines.set(row.item.id, line);
      }
    }
  }
  return ducts ? [...lines.values()] : [...lines.values(), ...vrfSetLines(project)];
}

const unitOf = (line: BudgetLine) => foldName(line.unit).replace(/\./g, "");
const startsWith = (line: BudgetLine, pattern: RegExp) =>
  pattern.test(foldName(line.description).replace(/\s+/g, " ").trim());
const isLump = (line: BudgetLine) =>
  /^(vb|verba)$/.test(unitOf(line)) ||
  (/^(cj|conj)$/.test(unitOf(line)) && startsWith(line, /^equipamentos\b/));
/** A whole duct network as one line of the budget: "Dutos e Conexões Flangeados | cj | 1". */
const isDuctNetwork = (line: BudgetLine) =>
  /^(cj|conj|vb|verba)$/.test(unitOf(line)) &&
  startsWith(line, /^(rede de dutos|dutos e conexoes|dutos metalicos|dutos flangeados)\b/);

function score(
  a: { line: BudgetLine; features: LineFeatures },
  b: { line: BudgetLine; features: LineFeatures },
): number | null {
  const ua = unitClass(a.line.unit);
  const ub = unitClass(b.line.unit);
  if (ua !== ub && ua !== "other" && ub !== "other") return null;
  return lineSimilarity(a.features, b.features);
}

const tabKey = (tab: string) => foldName(normalizeDiscipline(tab) ?? tab).trim();

/** Share of the quantity the two sides have in common that sits under the same discipline. */
function sameTabShare(ref: BudgetLine, cand: BudgetLine[]): number | null {
  const shares = (tabs: Record<string, number>[]) => {
    const out = new Map<string, number>();
    let total = 0;
    for (const t of tabs) {
      for (const [tab, q] of Object.entries(t)) {
        out.set(tabKey(tab), (out.get(tabKey(tab)) ?? 0) + q);
        total += q;
      }
    }
    if (total > 0) for (const [k, v] of out) out.set(k, v / total);
    return total > 0 ? out : null;
  };
  const r = shares([ref.tabs]);
  const c = shares(cand.map((l) => l.tabs));
  if (!r || !c) return null;
  let same = 0;
  for (const [tab, share] of r) same += Math.min(share, c.get(tab) ?? 0);
  return same;
}

function groupScore(
  lines: readonly BudgetLine[],
  agreementOf: (line: BudgetLine) => number | null,
): BudgetGroupScore {
  let sum = 0;
  let matched = 0;
  let value = 0;
  let valued = 0;
  for (const line of lines) {
    const a = agreementOf(line);
    if (a !== null) matched++;
    sum += a ?? 0;
    if (line.value !== null && line.value > 0) {
      value += line.value;
      valued += line.value * (a ?? 0);
    }
  }
  return {
    lines: lines.length,
    matched,
    coverage: lines.length === 0 ? null : sum / lines.length,
    valueCoverage: value === 0 ? null : valued / value,
  };
}

export function compareBudget(
  ref: BudgetReference,
  candidate: Project,
  options: BudgetCompareOptions = {},
): BudgetReport {
  const tolerance = options.tolerance ?? DEFAULT_QTY_TOLERANCE;
  const all = referenceLines(ref, options.allTabs);
  const ductNetworks = all.filter(isDuctNetwork);
  const lumps = all.filter((l) => isLump(l) && !isDuctNetwork(l));
  const refs = all
    .filter((l) => !isLump(l) && !isDuctNetwork(l))
    .map((line) => ({ line, features: lineFeatures(line.description) }));
  const cands = candidateLines(candidate).map((line) => ({
    line,
    features: lineFeatures(line.description),
  }));

  const pairing = pairUp(refs.length, cands.length, (r, c) => {
    const s = score(refs[r], cands[c]);
    return s !== null && s >= MATCH_SCORE ? s : null;
  });
  const groups = new Map<number, { cands: number[]; score: number }>();
  for (const [r, c] of pairing.pairs) {
    groups.set(r, { cands: [c], score: score(refs[r], cands[c]) ?? 0 });
  }
  // a line the agent split in two (VE-01 and VE-02 for the estimator's "Exaustor … | 2") is
  // still the estimator's line: what is left over joins the pair it is clearly part of
  const extra: number[] = [];
  for (const c of pairing.extra) {
    let best: { r: number; s: number } | null = null;
    for (const r of groups.keys()) {
      const s = score(refs[r], cands[c]);
      if (s !== null && s >= MERGE_SCORE && (!best || s > best.s)) best = { r, s };
    }
    if (best) groups.get(best.r)?.cands.push(c);
    else extra.push(c);
  }

  const matched: BudgetMatch[] = [];
  const agreement = new Map<BudgetLine, number>();
  for (const [r, group] of groups) {
    const reference = refs[r].line;
    const lines = group.cands.map((c) => cands[c].line);
    const candidateQty = lines.reduce((s, l) => s + l.qty, 0);
    const a = Math.min(reference.qty, candidateQty) / Math.max(reference.qty, candidateQty);
    agreement.set(reference, a);
    matched.push({
      reference,
      candidate: lines,
      candidateQty,
      error: (candidateQty - reference.qty) / reference.qty,
      agreement: a,
      score: group.score,
    });
  }
  matched.sort(
    (a, b) =>
      a.agreement - b.agreement ||
      a.reference.description.localeCompare(b.reference.description, "pt-BR"),
  );

  const refLines = refs.map((r) => r.line);
  const agreementOf = (line: BudgetLine) => agreement.get(line) ?? null;
  const byValue = (a: BudgetLine, b: BudgetLine) =>
    (b.value ?? 0) - (a.value ?? 0) || a.description.localeCompare(b.description, "pt-BR");
  const missed = pairing.missed.map((r) => refs[r].line).sort(byValue);

  const byClass: BudgetReport["byClass"] = {};
  for (const cls of ["count", "length", "weight", "area", "other"] as const) {
    const of = refLines.filter((l) => unitClass(l.unit) === cls);
    if (of.length > 0) byClass[cls] = groupScore(of, agreementOf);
  }
  const scored = ref.tabs.filter((t) => t.inSummary || options.allTabs);
  const byTab = scored.map((tab) => {
    // a line in several tabs counts in each of them, with the agreement of the whole line
    const of = refLines.filter((l) => tab.name in l.tabs);
    return { tab: tab.name, ...groupScore(of, agreementOf) };
  });

  const tabShares = matched
    .map((m) => sameTabShare(m.reference, m.candidate))
    .filter((v): v is number => v !== null);
  const value = refLines.reduce((s, l) => s + (l.value ?? 0), 0);

  return {
    reference: {
      tabs: scored.map((t) => t.name),
      tabsOutside: ref.tabs.filter((t) => !t.inSummary).map((t) => t.name),
      lines: refLines.length,
      lumps,
      ductNetworks,
      value: value > 0 ? value : null,
    },
    candidateDuctNetworks: candidateLines(candidate, true),
    lines: {
      matched: matched.length,
      missed: missed.length,
      extra: extra.length,
      ...rates(matched.length, missed.length, extra.length),
    },
    overall: groupScore(refLines, agreementOf),
    within: {
      tolerance,
      lines: matched.filter((m) => Math.abs(m.error) <= tolerance + 1e-9).length,
    },
    byClass,
    byTab,
    tabsRight:
      tabShares.length === 0 ? null : tabShares.reduce((s, v) => s + v, 0) / tabShares.length,
    matched,
    missed,
    extra: extra.map((c) => cands[c].line).sort(byValue),
  };
}
