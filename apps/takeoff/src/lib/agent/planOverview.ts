/**
 * What a plan settled, read off the takeoff: the scale of each page, the locations, the
 * disciplines and the inventory with what quantifies each entry. The agent's summary is its own
 * account of the plan; this is the plan as the app holds it, so the person approving reads both
 * and sees at once an entry that nothing accounts for. Pure: the approval card renders it, and
 * the snapshot of an approved plan the backend keeps (`planSnapshot`) is counted from it.
 */
import {
  TAKEOFF_PASS_PLAN_SUMMARY_MAX,
  type TakeoffPassPlanSnapshot,
} from "@rlpapp/shared/takeoff/agentPass";
import { projectSystems } from "../aiProposalDeletes";
import type { Project } from "../types";

/** One drawing of the takeoff, with the pages that have a scale and the ones that do not. */
export interface PlanDrawing {
  id: string;
  name: string;
  /** Pages with a scale set, numbered from 1, with the scale as the app labels it ("1:50"). */
  scaled: { page: number; scale: string }[];
  /** Pages with no scale, numbered from 1: lengths and areas cannot be quantified on them. */
  unscaled: number[];
}

/** What an inventory entry is tied to: what will quantify it, or why nothing will. */
export type PlanTie =
  | { kind: "item"; name: string; discipline: string }
  | { kind: "kit"; name: string }
  /** Left out of the marking on purpose: the entry's note says why. */
  | { kind: "note" }
  /**
   * Nothing accounts for it: it has neither line, kit nor note (`untied`), or what it was tied
   * to is gone (`line_gone`: the line was deleted; `kit_gone`: the kit left the catalog).
   */
  | { kind: "none"; why: "untied" | "line_gone" | "kit_gone" };

export interface PlanInventoryRow {
  id: string;
  /** Where it was read and what it says. */
  source: string;
  tie: PlanTie;
  note?: string;
  /** The quantity written on the sheet or counted on the plan. */
  quantity?: number;
  /** Nothing quantifies it and nothing says why: the plan does not account for it. */
  flagged: boolean;
}

export interface PlanOverview {
  /** The agent's summary of the plan; empty when no plan was put up. */
  summary: string;
  drawings: PlanDrawing[];
  locations: { id: string; name: string; regions: number }[];
  /** The budget tabs the plan uses, with the lines in each. */
  disciplines: { name: string; items: number }[];
  /** The inventory, the entries nothing accounts for first, then as it was read. */
  inventory: PlanInventoryRow[];
  counts: {
    /** Pages with a scale, over every drawing. */
    scaledPages: number;
    locations: number;
    disciplines: number;
    inventory: number;
    /** Entries with a note instead of a line or kit. */
    notes: number;
    /** Entries nothing accounts for. */
    flagged: number;
  };
}

/** A kit as the overview needs it: the catalog's kits, by id. */
export interface PlanKit {
  id: string;
  name: string;
}

export function planOverview(project: Project, kits: readonly PlanKit[] = []): PlanOverview {
  const workflow = project.aiWorkflow;
  const items = new Map(project.items.map((item) => [item.id, item]));
  const kitNames = new Map(kits.map((kit) => [kit.id, kit.name]));

  const drawings: PlanDrawing[] = project.drawings.map((drawing) => {
    const scaled: PlanDrawing["scaled"] = [];
    const unscaled: number[] = [];
    drawing.pages.forEach((page, i) => {
      if (page?.scale) scaled.push({ page: i + 1, scale: page.scale.label });
      else unscaled.push(i + 1);
    });
    return { id: drawing.id, name: drawing.name, scaled, unscaled };
  });

  const rows: PlanInventoryRow[] = (workflow?.inventory ?? []).map((entry) => {
    const note = entry.note?.trim() || undefined;
    let tie: PlanTie;
    if (entry.itemId) {
      const item = items.get(entry.itemId);
      tie = item
        ? { kind: "item", name: item.name, discipline: item.system || project.system }
        : { kind: "none", why: "line_gone" };
    } else if (entry.kitId) {
      const name = kitNames.get(entry.kitId);
      tie = name ? { kind: "kit", name } : { kind: "none", why: "kit_gone" };
    } else {
      tie = note ? { kind: "note" } : { kind: "none", why: "untied" };
    }
    return {
      id: entry.id,
      source: entry.source,
      tie,
      ...(note ? { note } : {}),
      ...(entry.quantity !== undefined ? { quantity: entry.quantity } : {}),
      flagged: tie.kind === "none",
    };
  });
  // stable: the flagged entries come first, each group in the order it was read
  const inventory = [...rows.filter((r) => r.flagged), ...rows.filter((r) => !r.flagged)];

  const zonesOf = new Map<string, number>();
  for (const zone of project.zones) {
    zonesOf.set(zone.locationId, (zonesOf.get(zone.locationId) ?? 0) + 1);
  }
  const locations = project.locations.map((l) => ({
    id: l.id,
    name: l.name,
    regions: zonesOf.get(l.id) ?? 0,
  }));
  const disciplines = projectSystems(project).map((s) => ({ name: s.name, items: s.items }));

  return {
    summary: workflow?.checkpoint?.summary ?? "",
    drawings,
    locations,
    disciplines,
    inventory,
    counts: {
      scaledPages: drawings.reduce((n, d) => n + d.scaled.length, 0),
      locations: locations.length,
      disciplines: disciplines.length,
      inventory: rows.length,
      notes: rows.filter((r) => r.tie.kind === "note").length,
      flagged: rows.filter((r) => r.flagged).length,
    },
  };
}

/**
 * The plan a person is approving, in the small form the backend keeps on the pass for audit:
 * the summary they read and how much the plan covered. Null when no plan was put up.
 */
export function planSnapshot(project: Project): TakeoffPassPlanSnapshot | null {
  if (!project.aiWorkflow?.checkpoint) return null;
  const { summary, counts } = planOverview(project);
  return {
    summary: summary.slice(0, TAKEOFF_PASS_PLAN_SUMMARY_MAX),
    locations: counts.locations,
    disciplines: counts.disciplines,
    inventory: counts.inventory,
    notes: counts.notes,
  };
}

/** A summary too long to show whole above the plan's sections: the card opens it on request. */
export function isLongPlanSummary(summary: string): boolean {
  return summary.length > 420 || summary.split("\n").length > 6;
}

/** A drawing's scaled pages grouped by scale, as the card lists them: "1:50" on pages "1-3, 5". */
export function pagesByScale(drawing: PlanDrawing): { scale: string; pages: string }[] {
  const byScale = new Map<string, number[]>();
  for (const { page, scale } of drawing.scaled) {
    byScale.set(scale, [...(byScale.get(scale) ?? []), page]);
  }
  return [...byScale].map(([scale, pages]) => ({ scale, pages: pageRanges(pages) }));
}

/** Page numbers as a person writes them: runs collapsed ("1-3, 5"). */
export function pageRanges(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    let end = i;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end++;
    parts.push(end > i ? `${sorted[i]}-${sorted[end]}` : String(sorted[i]));
    i = end;
  }
  return parts.join(", ");
}
