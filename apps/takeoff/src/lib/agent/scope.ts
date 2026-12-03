/**
 * Whether the agent quantified everything the sheet asks for: the inventory it read (each
 * schedule row and each callout, with the quantity written or counted) against what it marked,
 * and the parts of each page it never looked at closely enough to read. The first real takeoff
 * left out the antechamber grilles, specified only in callouts at the foot of the sheet that the
 * agent never zoomed into: nothing it did would have shown the miss.
 */
import type { Project } from "../types";
import { type CoverageGap, gapKey } from "./coverage";
import type { PageCoverage } from "./viewLog";

/** One thing the sheet asks for, as the agent read it. */
export interface ExpectedEntry {
  /** The entry's id in the saved inventory; none for a list passed to one review. */
  id?: string;
  /** Where it was read and what it says: "Quadro SS-05 (x3)", "Chamada: grelha 50x30 antecâmara". */
  source: string;
  /** The budget line that quantifies it. */
  itemId?: string;
  /** The kit that quantifies it, when its lines only exist once a run of the kit is marked. */
  kitId?: string;
  /** Pieces the sheet says or the agent counted (count lines only; runs of the kit for a kit). */
  quantity?: number;
  /** Why it is not marked (another sheet, by others, a doubt for the user). */
  note?: string;
}

export interface PageSeen {
  drawingId: string;
  drawingName: string;
  /** 0-based. */
  page: number;
  coverage: PageCoverage;
}

/** Regions listed per page before the rest is summed up. */
const REGION_LIMIT = 12;

const pct = (v: number) => `${Math.round(v * 100)}%`;
const r0 = (v: number) => Math.round(v);

export function inventoryGaps(
  project: Project,
  expected: readonly ExpectedEntry[] | undefined,
): CoverageGap[] {
  if (!expected) {
    return [
      {
        key: gapKey("no_inventory"),
        kind: "no_inventory",
        message:
          'No inventory to check against: record it with update_inventory (or pass "expected" here), one entry per schedule row and per callout on the sheet (a note with a leader naming a grille, louver, fan, detector...), each with the item_id that quantifies it and the quantity written or counted, or a note saying why it is not marked. Callouts away from the plan (at the foot or side of the sheet) are scope too.',
      },
    ];
  }
  const gaps: CoverageGap[] = [];
  const items = new Map(project.items.map((i) => [i.id, i]));
  const wanted = new Map<string, { quantity: number; sources: string[] }>();
  // lines the inventory counts on with no written quantity to compare: runs, areas, loose counts
  const relied = new Map<string, string[]>();
  // kits the inventory counts on: their lines are only created when a run of the kit is marked
  const kits = new Map<string, { quantity?: number; sources: string[]; explained: boolean }>();
  for (const e of expected) {
    if (!e.itemId && e.kitId) {
      const k = kits.get(e.kitId) ?? { sources: [], explained: true };
      if (e.quantity !== undefined) k.quantity = (k.quantity ?? 0) + e.quantity;
      k.sources.push(e.source);
      k.explained = k.explained && Boolean(e.note?.trim());
      kits.set(e.kitId, k);
      continue;
    }
    if (!e.itemId) {
      if (!e.note?.trim()) {
        gaps.push({
          key: gapKey("inventory", "unmarked", e.id ?? e.source),
          kind: "inventory",
          message: `"${e.source}" is on the sheet but quantified by no line: mark it, or give it a note saying why not.`,
        });
      }
      continue;
    }
    const item = items.get(e.itemId);
    if (!item) {
      gaps.push({
        key: gapKey("inventory", "no_line", e.id ?? e.source, e.itemId),
        kind: "inventory",
        message: `"${e.source}": no line has the id ${e.itemId}. Use the item_id create_item returned.`,
      });
      continue;
    }
    if (e.quantity === undefined || item.kind !== "count") {
      // a note says why nothing is drawn for it (by estimate, a riser off the sheet)
      if (!e.note?.trim()) relied.set(item.id, [...(relied.get(item.id) ?? []), e.source]);
      continue;
    }
    const w = wanted.get(item.id) ?? { quantity: 0, sources: [] };
    w.quantity += e.quantity;
    w.sources.push(e.source);
    wanted.set(item.id, w);
  }
  for (const [id, w] of wanted) {
    const item = items.get(id);
    if (!item) continue;
    const marked = project.measurements.filter((m) => m.itemId === id).length;
    if (marked !== w.quantity) {
      gaps.push({
        key: gapKey("inventory", "count", id),
        kind: "inventory",
        item: item.name,
        message: `${item.name}: the sheet asks for ${w.quantity} (${w.sources.join("; ")}) and ${marked} are marked. Find the missing ones (the same callout often points at several places) or correct the count.`,
      });
    }
  }
  // a line the inventory ties to the sheet with nothing drawn on it is not quantified: a run
  // has no written count to miss, so without this an unmeasured line would pass as covered
  const drawnOn = new Set(project.measurements.map((m) => m.itemId));
  for (const [id, sources] of relied) {
    const item = items.get(id);
    if (!item || wanted.has(id) || drawnOn.has(id)) continue;
    // typed by hand: quantified without a marking (app-kept systems take their runs instead)
    if (!item.derived && (item.manualQty ?? 0) > 0) continue;
    gaps.push({
      key: gapKey("inventory", "unmeasured", id),
      kind: "inventory",
      item: item.name,
      message: `${item.name}: the inventory ties it to the sheet (${sources.join("; ")}) and nothing is marked on it. Mark it (a run is measured along the drawn line), or give the entry a note saying why not.`,
    });
  }
  // a kit is covered by its runs: the measurements of one run share a link
  const kitRuns = new Map<string, Set<string>>();
  for (const m of project.measurements) {
    if (!m.kitId) continue;
    const runs = kitRuns.get(m.kitId) ?? new Set<string>();
    runs.add(m.linkId ?? m.id);
    kitRuns.set(m.kitId, runs);
  }
  for (const [kitId, k] of kits) {
    const runs = kitRuns.get(kitId)?.size ?? 0;
    if (runs === 0 && !k.explained) {
      gaps.push({
        key: gapKey("inventory", "kit", kitId),
        kind: "inventory",
        message: `The inventory counts on the kit ${kitId} (${k.sources.join("; ")}) and no run of it is marked. Mark it with add_kit_run, or give the entry a note saying why not.`,
      });
    } else if (runs > 0 && k.quantity !== undefined && runs !== k.quantity) {
      gaps.push({
        key: gapKey("inventory", "kit_count", kitId),
        kind: "inventory",
        message: `Kit ${kitId}: the sheet asks for ${k.quantity} (${k.sources.join("; ")}) and ${runs} ${runs === 1 ? "run is" : "runs are"} marked. Find the missing ones or correct the count.`,
      });
    }
  }
  return gaps;
}

export function unviewedGaps(pages: readonly PageSeen[]): CoverageGap[] {
  const gaps: CoverageGap[] = [];
  for (const p of pages) {
    const { seen, unseen } = p.coverage;
    if (unseen.length === 0) continue;
    const regions = unseen
      .slice(0, REGION_LIMIT)
      .map((r) => ({ x: r0(r.x), y: r0(r.y), w: r0(r.w), h: r0(r.h) }));
    gaps.push({
      key: gapKey("unviewed_area", p.drawingId, p.page),
      kind: "unviewed_area",
      drawing_id: p.drawingId,
      page: p.page + 1,
      regions,
      message: `Page ${p.page + 1} of ${p.drawingName}: ${pct(seen)} seen at a readable zoom. Look at the regions listed${unseen.length > REGION_LIMIT ? ` (and ${unseen.length - REGION_LIMIT} more)` : ""} with view_page, a few hundred points at a time: callouts, notes and symbols written only there are part of the takeoff. Blank paper is quick to clear.`,
    });
  }
  return gaps;
}
