/**
 * How well each phase of a pass did its own job, against the reference. The comparison of
 * compare.ts scores the takeoff a pass leaves at the end; a pass is four phases, each with its
 * own work, and a number for the whole says nothing about which one to fix (or which model each
 * one needs). So the runner keeps the takeoff as every run of a phase left it, and each phase is
 * judged on what it is there to produce:
 *
 * - reading: the pages read in full at a readable zoom, and the inventory: how many entries, and
 *   how many of the reference's lines an entry of it ended up tied to;
 * - planning: each page's scale, the locations, and the reference's lines (or the kits that make
 *   them) that exist before anything is marked, with how many lines were made off the catalog;
 * - marking: counts and lengths, precision and recall, as the takeoff stood when marking ended;
 * - checking: what the final review still lists, and how the accuracy moved while it ran.
 *
 * Every number is defined when the reference has nothing of its kind (no location, no length, no
 * kit): a share is then null, "nothing to judge", never zero or one; precision and recall follow
 * match.ts `rates` (agreement when neither takeoff has any, null for the side that is empty), and
 * the report prints "—" when neither has any. Pure.
 */
import type { TakeoffPassPhaseId } from "@rlpapp/shared/takeoff/agentPass";
import type { Project } from "../types";
import {
  type CompareOptions,
  compareTakeoffs,
  type EvalReport,
  itemKeys,
  measuredQuantities,
} from "./compare";
import { type Rates, rates } from "./match";

/** `hit` of `total`; the share is null when there is nothing of the kind to judge. */
export interface Share {
  hit: number;
  total: number;
  share: number | null;
}

export const shareOf = (hit: number, total: number): Share => ({
  hit,
  total,
  share: total === 0 ? null : hit / total,
});

/** The takeoff as one run of a phase left it. */
export interface PhaseSnapshot {
  phase: TakeoffPassPhaseId;
  attempt: number;
  project: Project;
}

/** One page of a drawing, as the reading left it. */
export interface PageRead {
  drawing: string;
  /** From 1. */
  page: number;
  /** Share of the page seen at a readable zoom, 0..1. */
  seen: number;
  /** Left out of the takeoff by the reading, with a reason (a cover sheet, another discipline). */
  outOfScope?: boolean;
}

export interface ReviewGap {
  kind: string;
  message: string;
}

/** What the runner saw of a pass, from which the quality of each phase is worked out. */
export interface PassEvidence {
  /** The takeoff before the pass ran. */
  initial?: Project;
  /** The takeoff at the end of each run of a phase, in the order they ran. */
  snapshots: PhaseSnapshot[];
  /** Every page of the drawings when the reading ended; absent when no reading ran. */
  pages?: PageRead[];
  /** What review_takeoff lists once the checking is over; absent when it could not be asked. */
  finalGaps?: ReviewGap[];
}

type Tally = Rates & { matched: number; missed: number; extra: number };

/** The comparison's headline numbers for one takeoff: what marking is judged on. */
export interface Accuracy {
  /** Count marks in the right place on the right line. */
  counts: Tally;
  /**
   * Lengths, line by line: what a line of both takeoffs has in common is the shorter of the
   * two, so a line measured too long loses precision and one measured too short loses recall.
   */
  lengths: Rates & { matched: number; reference: number; candidate: number };
  /** The quantity error weighed by price (compare.ts); null when nothing is priced. */
  valueError: number | null;
}

export interface ReadingQuality {
  /** Pages read in full at a readable zoom, of the ones the reading did not leave out. */
  pagesRead: Share;
  pagesOutOfScope: number;
  /** Mean share of each of those pages seen at a readable zoom; null with no page to read. */
  meanSeen: number | null;
  /** Entries in the inventory when the reading ended. */
  inventoryEntries: number;
  /**
   * Of the reference's lines with a measured quantity, how many an entry the reading wrote is
   * tied to, by its line or by its kit. Null while no entry is tied to anything: the pass did
   * not reach the plan, so what the inventory covers cannot be told yet.
   */
  inventoryRecall: Share | null;
  /** Reference lines no entry of the reading is tied to. */
  notInInventory: string[];
}

export interface PlanningQuality {
  /** Pages whose scale is the reference's, of the reference's pages with a scale. */
  scales: Share;
  /** Outlines matched by overlap, as in the comparison. */
  locations: Tally;
  /** Reference lines with a measured quantity that exist, as a line or as the kit that makes it. */
  lines: Share;
  linesMissing: string[];
  /** Duct networks and VRF systems of the reference that exist, counted by kind. */
  systems: Share;
  /** Lines the plan created off the catalog, of the lines it created. */
  offCatalog: Share;
}

export interface CheckingQuality {
  /** Gaps review_takeoff lists once the checking is over; null when it could not be asked. */
  gaps: { total: number; byKind: Record<string, number> } | null;
  /** The takeoff as the first run of the checking found it; null when that was not kept. */
  before: Accuracy | null;
  /** The takeoff as the last run of the checking left it. */
  after: Accuracy;
  /**
   * How the accuracy moved over the runs of the checking alone (a marking run it sent the pass
   * back to is not counted): F1 of counts and of lengths (up is better) and the value error
   * (down is better). Null where the two sides have nothing to compare.
   */
  moved: { countsF1: number | null; lengthsF1: number | null; valueError: number | null };
  /**
   * Whether the audit helped: by the value error when the reference is priced, else by the F1
   * of the counts. "same" under half a point; null with nothing to tell by.
   */
  verdict: "helped" | "hurt" | "same" | null;
}

/** Each phase's quality; a phase that did not run is absent. */
export interface PassQuality {
  reading?: ReadingQuality;
  planning?: PlanningQuality;
  marking?: Accuracy;
  checking?: CheckingQuality;
}

export function accuracyOf(report: EvalReport): Accuracy {
  const { counts, quantities } = report;
  let matched = 0;
  let reference = 0;
  let candidate = 0;
  for (const row of quantities.rows) {
    if (row.kind !== "linear") continue;
    matched += Math.min(row.reference, row.candidate);
    reference += row.reference;
    candidate += row.candidate;
  }
  return {
    counts: {
      matched: counts.matched.length,
      missed: counts.missed.length,
      extra: counts.extra.length,
      precision: counts.precision,
      recall: counts.recall,
      f1: counts.f1,
    },
    lengths: {
      matched,
      reference,
      candidate,
      // sums of floats: the common part can come out a hair over either side
      ...rates(matched, Math.max(0, reference - matched), Math.max(0, candidate - matched)),
    },
    valueError: quantities.valueError,
  };
}

/** The reference's lines with a measured quantity, under the keys the two takeoffs share. */
function referenceLines(reference: Project, candidate: Project) {
  const keys = itemKeys(reference, candidate);
  const { qty } = measuredQuantities(reference, keys.refKey);
  const lines = [...qty].filter(([, q]) => q > 0).map(([key]) => key);
  return { keys, lines, nameOf: (key: string) => keys.label.get(key)?.name ?? key };
}

/**
 * The lines a kit stands for: the reference's lines drawn with that kit, and the candidate's
 * own once a run of it is marked (a kit's lines only exist then).
 */
function kitLines(
  reference: Project,
  candidate: Project,
  keys: ReturnType<typeof itemKeys>,
  kitIds: ReadonlySet<string>,
): Set<string> {
  const out = new Set<string>();
  if (kitIds.size === 0) return out;
  const collect = (project: Project, lineKey: Map<string, string>) => {
    for (const m of project.measurements) {
      const key = m.kitId && kitIds.has(m.kitId) ? lineKey.get(m.itemId) : undefined;
      if (key) out.add(key);
    }
  };
  collect(reference, keys.refKey);
  collect(candidate, keys.candKey);
  return out;
}

const kitIdsOf = (entries: readonly { kitId?: string }[]) =>
  new Set(entries.flatMap((e) => (e.kitId ? [e.kitId] : [])));

/**
 * `atReading` is the takeoff when the reading ended; `tied` the latest one, where the plan has
 * tied the reading's entries to lines or kits (and marking has made the kits' lines).
 */
function readingQuality(
  reference: Project,
  atReading: Project,
  tied: Project,
  pages: readonly PageRead[],
): ReadingQuality {
  const inScope = pages.filter((p) => !p.outOfScope);
  const written = new Set((atReading.aiWorkflow?.inventory ?? []).map((e) => e.id));
  const entries = (tied.aiWorkflow?.inventory ?? []).filter((e) => written.has(e.id));
  const { keys, lines, nameOf } = referenceLines(reference, tied);
  const covered = kitLines(reference, tied, keys, kitIdsOf(entries));
  for (const e of entries) {
    const key = e.itemId ? keys.candKey.get(e.itemId) : undefined;
    if (key) covered.add(key);
  }
  const anyTied = entries.some((e) => e.itemId || e.kitId);
  const missing = lines.filter((key) => !covered.has(key));
  return {
    pagesRead: shareOf(inScope.filter((p) => p.seen >= 1 - 1e-9).length, inScope.length),
    pagesOutOfScope: pages.length - inScope.length,
    meanSeen:
      inScope.length === 0 ? null : inScope.reduce((s, p) => s + p.seen, 0) / inScope.length,
    inventoryEntries: written.size,
    inventoryRecall: anyTied ? shareOf(lines.length - missing.length, lines.length) : null,
    notInInventory: anyTied ? missing.map(nameOf).sort((a, b) => a.localeCompare(b, "pt-BR")) : [],
  };
}

function planningQuality(reference: Project, plan: Project, report: EvalReport): PlanningQuality {
  const { keys, lines, nameOf } = referenceLines(reference, plan);
  const created = plan.items.filter((i) => !i.derived);
  const existing = kitLines(reference, plan, keys, kitIdsOf(plan.aiWorkflow?.inventory ?? []));
  for (const item of created) {
    const key = keys.candKey.get(item.id);
    if (key) existing.add(key);
  }
  const missing = lines.filter((key) => !existing.has(key));
  const derived = (p: Project, kind: "duct" | "vrf") =>
    p.items.filter((i) => i.derived === kind).length;
  const systems = (["duct", "vrf"] as const).map((kind) => ({
    reference: derived(reference, kind),
    candidate: derived(plan, kind),
  }));
  const { locations, scales, catalog } = report;
  return {
    scales: shareOf(scales.pages.length - scales.wrong, scales.pages.length),
    locations: {
      matched: locations.matched.length,
      missed: locations.missed.length,
      extra: locations.extra.length,
      precision: locations.precision,
      recall: locations.recall,
      f1: locations.f1,
    },
    lines: shareOf(lines.length - missing.length, lines.length),
    linesMissing: missing.map(nameOf).sort((a, b) => a.localeCompare(b, "pt-BR")),
    systems: shareOf(
      systems.reduce((s, k) => s + Math.min(k.reference, k.candidate), 0),
      systems.reduce((s, k) => s + k.reference, 0),
    ),
    offCatalog: shareOf(catalog.offCatalog.length, created.length),
  };
}

function checkingQuality(
  steps: readonly { before: Accuracy | null; after: Accuracy }[],
  finalGaps: readonly ReviewGap[] | undefined,
): CheckingQuality {
  const moved = (pick: (a: Accuracy) => number | null): number | null => {
    const deltas = steps.flatMap((s) => {
      const from = s.before ? pick(s.before) : null;
      const to = pick(s.after);
      return from === null || to === null ? [] : [to - from];
    });
    return deltas.length === 0 ? null : deltas.reduce((sum, d) => sum + d, 0);
  };
  const movement = {
    countsF1: moved((a) => a.counts.f1),
    lengthsF1: moved((a) => a.lengths.f1),
    valueError: moved((a) => a.valueError),
  };
  const byKind: Record<string, number> = {};
  for (const gap of finalGaps ?? []) byKind[gap.kind] = (byKind[gap.kind] ?? 0) + 1;
  return {
    gaps: finalGaps ? { total: finalGaps.length, byKind } : null,
    before: steps[0].before,
    after: steps[steps.length - 1].after,
    moved: movement,
    verdict: verdictOf(movement),
  };
}

function verdictOf(moved: CheckingQuality["moved"]): CheckingQuality["verdict"] {
  const better = moved.valueError !== null ? -moved.valueError : moved.countsF1;
  if (better === null) return null;
  return Math.abs(better) < 0.005 ? "same" : better > 0 ? "helped" : "hurt";
}

export function passQuality(
  reference: Project,
  evidence: PassEvidence,
  options: CompareOptions = {},
): PassQuality {
  const { snapshots } = evidence;
  const reports = new Map<Project, EvalReport>();
  const reportOf = (project: Project): EvalReport => {
    let report = reports.get(project);
    if (!report) {
      report = compareTakeoffs(reference, project, options);
      reports.set(project, report);
    }
    return report;
  };
  const lastOf = (phase: TakeoffPassPhaseId) =>
    [...snapshots].reverse().find((s) => s.phase === phase)?.project;
  const out: PassQuality = {};

  const reading = lastOf("reading");
  if (reading) {
    const latest = snapshots[snapshots.length - 1].project;
    out.reading = readingQuality(reference, reading, latest, evidence.pages ?? []);
  }
  const plan = lastOf("planning");
  if (plan) out.planning = planningQuality(reference, plan, reportOf(plan));
  const marked = lastOf("marking");
  if (marked) out.marking = accuracyOf(reportOf(marked));

  const steps = snapshots.flatMap((s, i) => {
    if (s.phase !== "checking") return [];
    const before = i === 0 ? evidence.initial : snapshots[i - 1].project;
    return [
      {
        before: before ? accuracyOf(reportOf(before)) : null,
        after: accuracyOf(reportOf(s.project)),
      },
    ];
  });
  if (steps.length > 0) out.checking = checkingQuality(steps, evidence.finalGaps);
  return out;
}

const meanOf = (values: readonly (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((s, v) => s + v, 0) / known.length;
};

const sumShares = (shares: readonly Share[]): Share =>
  shareOf(
    shares.reduce((s, x) => s + x.hit, 0),
    shares.reduce((s, x) => s + x.total, 0),
  );

function sumTallies(tallies: readonly Tally[]): Tally {
  const sum = (pick: (t: Tally) => number) => tallies.reduce((s, t) => s + pick(t), 0);
  const total = {
    matched: sum((t) => t.matched),
    missed: sum((t) => t.missed),
    extra: sum((t) => t.extra),
  };
  return { ...total, ...rates(total.matched, total.missed, total.extra) };
}

function combineAccuracy(list: readonly Accuracy[]): Accuracy {
  const sum = (pick: (a: Accuracy) => number) => list.reduce((s, a) => s + pick(a), 0);
  const matched = sum((a) => a.lengths.matched);
  const reference = sum((a) => a.lengths.reference);
  const candidate = sum((a) => a.lengths.candidate);
  return {
    counts: sumTallies(list.map((a) => a.counts)),
    lengths: {
      matched,
      reference,
      candidate,
      ...rates(matched, Math.max(0, reference - matched), Math.max(0, candidate - matched)),
    },
    valueError: meanOf(list.map((a) => a.valueError)),
  };
}

/**
 * The quality of several passes as one, for the totals of a set: pages, lines, marks and
 * lengths are summed before the rates, so a big sheet weighs more (as report.ts `totalsOf`
 * does); errors, movements and plain counts (inventory entries, gaps) are averaged. A phase no
 * pass ran is absent, and the lists of names are left out.
 */
export function combineQuality(list: readonly PassQuality[]): PassQuality {
  const out: PassQuality = {};
  const reading = list.flatMap((q) => (q.reading ? [q.reading] : []));
  if (reading.length > 0) {
    const recalls = reading.flatMap((r) => (r.inventoryRecall ? [r.inventoryRecall] : []));
    out.reading = {
      pagesRead: sumShares(reading.map((r) => r.pagesRead)),
      pagesOutOfScope: reading.reduce((s, r) => s + r.pagesOutOfScope, 0),
      meanSeen: meanOf(reading.map((r) => r.meanSeen)),
      inventoryEntries: meanOf(reading.map((r) => r.inventoryEntries)) ?? 0,
      inventoryRecall: recalls.length > 0 ? sumShares(recalls) : null,
      notInInventory: [],
    };
  }
  const planning = list.flatMap((q) => (q.planning ? [q.planning] : []));
  if (planning.length > 0) {
    out.planning = {
      scales: sumShares(planning.map((p) => p.scales)),
      locations: sumTallies(planning.map((p) => p.locations)),
      lines: sumShares(planning.map((p) => p.lines)),
      linesMissing: [],
      systems: sumShares(planning.map((p) => p.systems)),
      offCatalog: sumShares(planning.map((p) => p.offCatalog)),
    };
  }
  const marking = list.flatMap((q) => (q.marking ? [q.marking] : []));
  if (marking.length > 0) out.marking = combineAccuracy(marking);
  const checking = list.flatMap((q) => (q.checking ? [q.checking] : []));
  if (checking.length > 0) {
    const gaps = checking.flatMap((c) => (c.gaps ? [c.gaps] : []));
    const byKind: Record<string, number> = {};
    for (const g of gaps) {
      for (const [kind, n] of Object.entries(g.byKind)) byKind[kind] = (byKind[kind] ?? 0) + n;
    }
    const before = checking.flatMap((c) => (c.before ? [c.before] : []));
    const moved = {
      countsF1: meanOf(checking.map((c) => c.moved.countsF1)),
      lengthsF1: meanOf(checking.map((c) => c.moved.lengthsF1)),
      valueError: meanOf(checking.map((c) => c.moved.valueError)),
    };
    out.checking = {
      gaps: gaps.length > 0 ? { total: meanOf(gaps.map((g) => g.total)) ?? 0, byKind } : null,
      before: before.length > 0 ? combineAccuracy(before) : null,
      after: combineAccuracy(checking.map((c) => c.after)),
      moved,
      verdict: verdictOf(moved),
    };
  }
  return out;
}
