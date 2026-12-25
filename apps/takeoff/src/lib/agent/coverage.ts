/**
 * What a first pass usually leaves out, found from the takeoff alone so the agent checks its own
 * work before reporting: equipment marked with no run (refrigerant line, drain, duct) near it,
 * lines off the catalog while the catalog has similar materials, lines on no discipline tab,
 * lengths on pages without a scale, and markings outside every location. Each was a real miss
 * of the agent's first runs. What the agent read but did not mark, and the parts of a sheet it
 * never looked at, are in scope.ts.
 */

import { rankCatalog } from "@rlpapp/takeoff-core/catalogMatch";
import { aiStats } from "../aiReview";
import { type CatalogEntry, normalizeDiscipline } from "../catalog";
import { distToPolyline, type Pt } from "../geom";
import { locationIdOf, measurementQty, NO_LOCATION, pageScale } from "../quantities";
import { foldName } from "../text";
import type { Item, Project } from "../types";
import { toBaseUnit } from "../units";

/** How far from an equipment a run may end and still be its run, in metres. */
export const RUN_REACH_M = 1.5;
/** The same reach on a page without a scale, in page points. */
const UNSCALED_REACH_PT = 60;

const EQUIPMENT =
  /evaporadora|condensadora|\bsplit\b|hi-?wall|cassete|piso.?teto|fan.?coil|\bvrf\b|\bvrv\b|exaustor|ventilador|splitvent|insuflador/;
/** Accessories named after the equipment they serve, which need no run of their own. */
const ACCESSORY = /suporte|caixa|quadro|modulo|registro|grelha|filtro|controle|mao de obra/;

/** A budget line for a machine that is connected by a run (pipe, drain or duct). */
export const isEquipment = (item: Pick<Item, "name" | "kind">): boolean => {
  const name = foldName(item.name);
  return item.kind === "count" && EQUIPMENT.test(name) && !ACCESSORY.test(name);
};

export type GapKind =
  | "equipment_without_run"
  | "off_catalog"
  | "no_discipline"
  | "unscaled_page"
  | "no_locations"
  | "outside_locations"
  | "no_inventory"
  | "inventory"
  | "unviewed_area";

export interface CoverageGap {
  /** A short name the gap keeps from one review to the next (see `gapKey`). */
  key: string;
  kind: GapKind;
  message: string;
  item?: string;
  drawing_id?: string;
  page?: number;
  at?: Pt;
  similar?: string[];
  regions?: { x: number; y: number; w: number; h: number }[];
}

/**
 * The key of a gap: its kind, plus a short hash of what it is about when a review can list
 * several of that kind (the marking, the line, the page). The same gap gets the same key on
 * every review while it stands, so the agent can quote it when it closes the pass with a reason
 * for leaving it (finish_check), and the app can tell later whether it still stands.
 */
export function gapKey(kind: GapKind, ...about: (string | number)[]): string {
  if (about.length === 0) return kind;
  const text = about.join("\u0000");
  // FNV-1a, 32 bits: short enough to quote, and a review lists far too few gaps to collide
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${kind}:${(hash >>> 0).toString(36)}`;
}

export interface DisciplineSummary {
  discipline: string;
  lines: number;
  pieces: number;
  /** Measured length, in the takeoff's unit. */
  length: number;
}

export interface CoverageReport {
  disciplines: DisciplineSummary[];
  gaps: CoverageGap[];
  pending_suggestions: number;
}

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * Systems whose equipment and runs go on different tabs but belong together: an AC unit sits on
 * the equipment tab and its line set on the infrastructure one. Any other tab is its own family.
 */
function family(tab: string): string {
  const d = foldName(normalizeDiscipline(tab) ?? tab);
  return /\bac\b|infra|ar condicionado|split|vrf/.test(d) ? "ac" : d;
}

export function reviewCoverage(project: Project, catalog: readonly CatalogEntry[]): CoverageReport {
  const gaps: CoverageGap[] = [];
  const items = new Map(project.items.map((i) => [i.id, i]));
  const tab = (i: Item) => i.system?.trim() || project.system.trim();

  // runs: every linear marking, by page, with the family of its tab
  const runs = new Map<string, { path: Pt[]; family: string }[]>();
  for (const m of project.measurements) {
    const item = items.get(m.itemId);
    if (item?.kind !== "linear" || m.points.length < 2) continue;
    const key = `${m.drawingId}#${m.page}`;
    runs.set(key, [...(runs.get(key) ?? []), { path: m.points, family: family(tab(item)) }]);
  }
  for (const m of project.measurements) {
    const item = items.get(m.itemId);
    if (!item || !isEquipment(item)) continue;
    const scale = pageScale(project, m.drawingId, m.page);
    const reach = scale
      ? scale.pointsPerUnit * toBaseUnit(RUN_REACH_M, "m", scale.unit)
      : UNSCALED_REACH_PT;
    const at = m.points[0];
    const own = family(tab(item));
    // a duct of another system passing by does not connect this unit
    const near = (runs.get(`${m.drawingId}#${m.page}`) ?? []).some(
      (run) => run.family === own && distToPolyline(at, run.path) <= reach,
    );
    if (near) continue;
    gaps.push({
      key: gapKey("equipment_without_run", m.id),
      kind: "equipment_without_run",
      item: item.name,
      drawing_id: m.drawingId,
      page: m.page + 1,
      at: { x: round(at.x), y: round(at.y) },
      message: `${item.name}${m.label ? ` ${m.label}` : ""} has no run measured within ${RUN_REACH_M} m. Measure what connects it as drawn (refrigerant line set with a kit, drain, duct) or say in the report why it is not on this drawing (e.g. the riser to another floor).`,
    });
  }

  // lines a kit made: their materials are the company's own kit definition, not the agent's pick
  const kitLines = new Set(project.measurements.filter((m) => m.kitId).map((m) => m.itemId));
  const loose = new Set(project.measurements.filter((m) => !m.kitId).map((m) => m.itemId));
  for (const item of project.items) {
    // a line the agent already justified is not raised again
    if (item.derived || item.catalogId || item.offCatalogReason) continue;
    if (kitLines.has(item.id) && !loose.has(item.id)) continue;
    const similar = rankCatalog(catalog, item.name, 3).map((r) => r.entry.name);
    if (similar.length === 0) continue;
    gaps.push({
      key: gapKey("off_catalog", item.id),
      kind: "off_catalog",
      item: item.name,
      similar,
      message: `"${item.name}" is not a catalog material. Check whether one of the similar materials is its equivalent (the drawing's brand is usually a reference); if so, the line should use it.`,
    });
  }

  const untabbed = project.items.filter((i) => !i.derived && !tab(i));
  const tabs = new Set(project.items.map(tab).filter(Boolean));
  if (untabbed.length > 0) {
    gaps.push({
      key: gapKey("no_discipline"),
      kind: "no_discipline",
      message: `${untabbed.length} line(s) on no discipline tab${tabs.size > 0 ? `, while others are on ${[...tabs].join(", ")}` : ""}: ${untabbed.map((i) => i.name).join("; ")}. Each system on the drawing (exhaust, pressurisation, fire detection, AC...) is its own tab: create_item again with "discipline".`,
    });
  }

  for (const d of project.drawings) {
    d.pages.forEach((pm, page) => {
      if (pm.scale) return;
      const measured = project.measurements.some(
        (m) => m.drawingId === d.id && m.page === page && items.get(m.itemId)?.kind !== "count",
      );
      if (measured) {
        gaps.push({
          key: gapKey("unscaled_page", d.id, page),
          kind: "unscaled_page",
          drawing_id: d.id,
          page: page + 1,
          message: `Page ${page + 1} of ${d.name} has lengths or areas but no scale: they count as zero until set_scale.`,
        });
      }
    });
  }

  const marked = project.measurements.filter((m) => items.has(m.itemId) && m.points.length > 0);
  if (marked.length > 0 && project.locations.length === 0) {
    gaps.push({
      key: gapKey("no_locations"),
      kind: "no_locations",
      message: `${marked.length} marking(s) and no location: the budget groups what is measured by ambiente. Mark the named rooms and zones that hold equipment, terminals or runs with create_location (point, with ignore_hatch when ceiling hatch or text splits the room; else a polygon).`,
    });
  } else if (marked.length > 0) {
    const outside = new Map<string, number>();
    for (const m of marked) {
      const item = items.get(m.itemId);
      if (!item) continue;
      if (locationIdOf(project, m, item.kind) === NO_LOCATION) {
        outside.set(item.name, (outside.get(item.name) ?? 0) + 1);
      }
    }
    if (outside.size > 0) {
      const total = [...outside.values()].reduce((a, b) => a + b, 0);
      gaps.push({
        key: gapKey("outside_locations"),
        kind: "outside_locations",
        message: `${total} marking(s) in no location: ${[...outside].map(([n, c]) => `${n} (${c})`).join("; ")}. Mark the rooms they are in, or say why they belong to none.`,
      });
    }
  }

  const byTab = new Map<string, DisciplineSummary>();
  for (const item of project.items) {
    if (item.derived) continue;
    const name = tab(item) || "(sem disciplina)";
    const row = byTab.get(name) ?? { discipline: name, lines: 0, pieces: 0, length: 0 };
    row.lines++;
    byTab.set(name, row);
  }
  for (const m of project.measurements) {
    const item = items.get(m.itemId);
    if (!item || item.derived) continue;
    const row = byTab.get(tab(item) || "(sem disciplina)");
    if (!row) continue;
    if (item.kind === "count") row.pieces++;
    else if (item.kind === "linear") {
      row.length += measurementQty(m, "linear", pageScale(project, m.drawingId, m.page)) ?? 0;
    }
  }

  return {
    disciplines: [...byTab.values()].map((r) => ({ ...r, length: round(r.length) })),
    gaps,
    pending_suggestions: aiStats(project).pending,
  };
}
