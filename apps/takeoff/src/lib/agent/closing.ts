/**
 * How the check closes a pass (finish_check): which gaps of the final review a reason can
 * settle and which have to be fixed, whether a set of justifications settles a review, and what
 * the person reviewing the suggestions is shown of the gaps left open. Pure: the tool that
 * runs the review and stores the closing is finishCheck.ts.
 */
import { type CatalogStore, mergeCatalog } from "../catalog";
import type { AiJustifiedGap, Project } from "../types";
import { type CoverageGap, type GapKind, reviewCoverage } from "./coverage";

/**
 * Gaps a reason can settle. Whether each is a defect depends on what the drawing shows or on a
 * choice the estimator can check: a unit whose line set is on another sheet, a line kept off the
 * catalog on purpose, a run that belongs to no room, a takeoff of one system with no tabs.
 *
 * Every other kind has to be fixed, because it leaves the reading or the numbers incomplete
 * whatever the reason given: a part of a page never seen at a readable zoom (what is written
 * there is unknown), a length on a page with no scale (it counts as zero), and everything about
 * the inventory. The inventory has its own way out, kept where the plan's reader sees it: the
 * entry's note, or its corrected count. It is also what the marking phase is held to, so a gap
 * there sends the pass back to marking and could not close the check anyway.
 */
export const JUSTIFIABLE_GAPS: readonly GapKind[] = [
  "equipment_without_run",
  "off_catalog",
  "no_discipline",
  "no_locations",
  "outside_locations",
];

export const canJustify = (kind: GapKind): boolean => JUSTIFIABLE_GAPS.includes(kind);

/** One gap the agent asks to leave open: its key in the review, and why. */
export interface Justification {
  gap: string;
  reason: string;
}

export interface CheckVerdict {
  /** The gaps left open with a reason, as the closing stores them. */
  justified: AiJustifiedGap[];
  /** The gaps still to settle: neither gone nor justified, or not of a kind a reason settles. */
  open: CoverageGap[];
  /** What is wrong with the justifications themselves, for the model. */
  refused: string[];
}

/**
 * Hold a review against the justifications given for it. The check may close only when nothing
 * is `open` and nothing was `refused`: a justification has to name a gap the review lists now
 * (one made up, or of a gap since fixed, would put a reason on record for nothing), once, and
 * of a kind a reason can settle.
 */
export function settleReview(
  gaps: readonly CoverageGap[],
  justifications: readonly Justification[],
): CheckVerdict {
  const byKey = new Map(gaps.map((g) => [g.key, g]));
  const reasons = new Map<string, string>();
  const refused: string[] = [];
  for (const [i, j] of justifications.entries()) {
    const gap = byKey.get(j.gap);
    if (!gap) {
      refused.push(
        `justifications[${i}]: the review lists no gap with the key "${j.gap}". Quote the key as review_takeoff gives it, and drop the justification of a gap you fixed.`,
      );
    } else if (!canJustify(gap.kind)) {
      refused.push(
        `justifications[${i}]: "${j.gap}" cannot be justified, it has to be fixed (a gap of the kind ${gap.kind}).`,
      );
    } else if (reasons.has(j.gap)) {
      refused.push(`justifications[${i}]: "${j.gap}" is justified twice.`);
    } else {
      reasons.set(j.gap, j.reason);
    }
  }
  const justified: AiJustifiedGap[] = [];
  const open: CoverageGap[] = [];
  for (const gap of gaps) {
    const reason = reasons.get(gap.key);
    if (reason === undefined) {
      open.push(gap);
      continue;
    }
    justified.push({
      gap: gap.key,
      kind: gap.kind,
      ...(gap.item ? { item: gap.item } : {}),
      ...(gap.page !== undefined ? { page: gap.page } : {}),
      reason,
    });
  }
  return { justified, open, refused };
}

/** The kinds a closing can hold, as the person reviewing reads them. */
const KIND_LABELS: Record<string, string> = {
  equipment_without_run: "Equipamento sem trecho",
  off_catalog: "Linha fora do catálogo",
  no_discipline: "Linhas sem disciplina",
  no_locations: "Marcações sem nenhum local",
  outside_locations: "Marcações fora dos locais",
};

/** One line of "Pendências justificadas pelo agente": identical cases are shown as one. */
export interface JustifiedGapRow {
  key: string;
  /** What kind of gap it is, in Portuguese. */
  title: string;
  /** What it is about: the line, and the page or how many markings share the reason. */
  detail?: string;
  reason: string;
}

/**
 * The gaps the agent left open when it closed the pass, for the person reviewing its
 * suggestions: each with the agent's reason, and only while it still stands on the takeoff (a
 * run drawn since, or the marking discarded, takes its line away). The same line with the same
 * reason on several markings is one row.
 */
export function justifiedGapRows(project: Project, catalog: CatalogStore): JustifiedGapRow[] {
  const justified = project.aiWorkflow?.closing?.justified ?? [];
  if (justified.length === 0) return [];
  // every kind a reason can settle is found from the takeoff alone, so it can be checked here
  const standing = new Set(reviewCoverage(project, mergeCatalog(catalog)).gaps.map((g) => g.key));
  const groups = new Map<string, { first: AiJustifiedGap; count: number }>();
  for (const j of justified) {
    if (!standing.has(j.gap)) continue;
    const id = `${j.kind}\u0000${j.item ?? ""}\u0000${j.reason}`;
    const group = groups.get(id);
    if (group) group.count++;
    else groups.set(id, { first: j, count: 1 });
  }
  return [...groups.values()].map(({ first, count }) => {
    const where =
      count > 1
        ? `${count} marcações`
        : first.page !== undefined
          ? `página ${first.page}`
          : undefined;
    const detail = [first.item, where].filter(Boolean).join(" · ");
    return {
      key: first.gap,
      title: KIND_LABELS[first.kind] ?? "Pendência",
      ...(detail ? { detail } : {}),
      reason: first.reason,
    };
  });
}
