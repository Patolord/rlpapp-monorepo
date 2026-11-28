/**
 * Structured breakdown of pending AI suggestions (`ai === "suggested"`), grouped by
 * location ("Local") and broken down into actionable parts (location outline, kits,
 * duct networks, VRF systems, and regular budget items) so the user can inspect,
 * focus, adjust, accept or discard piece by piece instead of all at once.
 */

import { ductLabel, FLANGE_LABELS, INSULATION_LABELS } from "@rlpapp/shared/engenharia/ducts";
import type { CatalogStore } from "./catalog";
import { type Box, bbox, type Pt } from "./geom";
import { kitMode, runLabel } from "./kits";
import {
  formatItemQty,
  markingSheet,
  measurementQty,
  pageScale,
  repeatOf,
  zoneOf,
} from "./quantities";
import {
  drawingOf,
  type Item,
  locationOf,
  type Measurement,
  type Project,
  type Zone,
} from "./types";
import { formatQty, type Kind } from "./units";
import { vrfTag } from "./vrf";

export interface AiFocusTarget {
  drawingId: string;
  page: number;
  box: Box;
}

export interface AiReviewZoneEntry {
  id: string;
  drawingId: string;
  drawingName: string;
  page: number;
  repeat: number;
  box: Box;
}

export interface AiReviewMeasurementEntry {
  id: string;
  itemId: string;
  drawingId: string;
  drawingName: string;
  page: number;
  label?: string;
  detail?: string;
  qtyLabel: string;
  unscaled: boolean;
  vertical: number;
  repeat: number;
  system?: string;
  box: Box;
}

export interface AiReviewKitMember {
  id: string;
  itemId: string;
  itemName: string;
  color: string;
  qtyLabel: string;
}

export interface AiReviewKitRun {
  linkId: string;
  ids: string[];
  drawingId: string;
  drawingName: string;
  page: number;
  label?: string;
  qtyLabel: string;
  unscaled: boolean;
  vertical: number;
  repeat: number;
  isLinear: boolean;
  members: AiReviewKitMember[];
  box: Box;
}

export type AiReviewPart =
  | {
      kind: "zone";
      key: string;
      locationId: string;
      title: string;
      ids: string[];
      summary: string;
      entries: AiReviewZoneEntry[];
      focusTarget: AiFocusTarget | null;
    }
  | {
      kind: "kit";
      key: string;
      kitId: string | null;
      title: string;
      ids: string[];
      summary: string;
      isLinear: boolean;
      runs: AiReviewKitRun[];
      focusTarget: AiFocusTarget | null;
    }
  | {
      kind: "duct";
      key: string;
      itemId: string;
      title: string;
      color: string;
      discipline: string;
      ids: string[];
      summary: string;
      entries: AiReviewMeasurementEntry[];
      focusTarget: AiFocusTarget | null;
    }
  | {
      kind: "vrf";
      key: string;
      itemId: string;
      title: string;
      color: string;
      discipline: string;
      ids: string[];
      summary: string;
      entries: AiReviewMeasurementEntry[];
      focusTarget: AiFocusTarget | null;
    }
  | {
      kind: "item";
      key: string;
      itemId: string;
      itemKind: Kind;
      title: string;
      color: string;
      discipline: string;
      ids: string[];
      summary: string;
      unscaled: number;
      entries: AiReviewMeasurementEntry[];
      focusTarget: AiFocusTarget | null;
    };

export interface AiReviewSection {
  /** Location id, or `""` for markings outside any location ("Sem local"). */
  key: string;
  locationId: string | null;
  name: string;
  color: string;
  /** True when the location exists and all of its regions were suggested by the AI. */
  isNewLocation: boolean;
  /** Total pending markings + regions inside this section. */
  pendingCount: number;
  /** Every pending zone id and measurement id in this section. */
  ids: string[];
  parts: AiReviewPart[];
  /** Primary drawing/page order for natural stepping through the project. */
  primaryDrawingId: string | null;
  primaryPage: number;
  focusTarget: AiFocusTarget | null;
}

export interface AiReviewPlan {
  totalPending: number;
  sections: AiReviewSection[];
}

const UNLOCATED_KEY = "";
const UNLOCATED_COLOR = "#8b5cf6";

function boxWithMinExtent(points: readonly Pt[]): Box {
  const b = bbox(points);
  const pad = 12;
  if (b.maxX - b.minX < pad * 2 || b.maxY - b.minY < pad * 2) {
    return {
      minX: b.minX - pad,
      minY: b.minY - pad,
      maxX: b.maxX + pad,
      maxY: b.maxY + pad,
    };
  }
  return b;
}

function mergeBoxes(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boxes) {
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

function focusForItems(
  items: readonly { drawingId: string; page: number; box: Box }[],
  preferredDrawingId?: string | null,
): AiFocusTarget | null {
  if (items.length === 0) return null;
  const pick =
    (preferredDrawingId ? items.find((x) => x.drawingId === preferredDrawingId) : undefined) ??
    items[0];
  const samePage = items.filter((x) => x.drawingId === pick.drawingId && x.page === pick.page);
  const box = mergeBoxes(samePage.map((x) => x.box));
  if (!box) return null;
  return { drawingId: pick.drawingId, page: pick.page, box };
}

function drawingNameOf(project: Project, drawingId: string): string {
  return drawingOf(project, drawingId)?.name ?? "Planta";
}

function formatRunQty(
  project: Project,
  m: Measurement,
  item: Item,
  zone: Zone | null,
): { qty: number | null; label: string; unscaled: boolean } {
  const scale = pageScale(project, m.drawingId, m.page);
  const base = measurementQty(m, item.kind, scale);
  if (base === null) {
    return { qty: null, label: "sem escala", unscaled: true };
  }
  const rep = repeatOf(project, m, item.kind, zone);
  const total =
    (base + (item.kind === "linear" ? (m.vertical ?? 0) : 0)) * (item.factor ?? 1) * rep;
  if (item.derived) {
    return { qty: total, label: formatQty("linear", total, project.unit), unscaled: false };
  }
  return { qty: total, label: formatItemQty(item, total, project.unit), unscaled: false };
}

interface SectionDraft {
  key: string;
  locationId: string | null;
  zones: Zone[];
  kitGroups: Map<string, Measurement[]>;
  measurements: Measurement[];
}

export function buildAiReviewPlan(
  project: Project,
  catalog: Pick<CatalogStore, "kits">,
): AiReviewPlan {
  const itemsById = new Map(project.items.map((i) => [i.id, i]));
  const kitsById = new Map(catalog.kits.map((k) => [k.id, k]));
  const drawingIndex = new Map(project.drawings.map((d, idx) => [d.id, idx]));

  const drafts = new Map<string, SectionDraft>();
  const ensureDraft = (locationId: string | null): SectionDraft => {
    const key = locationId ?? UNLOCATED_KEY;
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        key,
        locationId,
        zones: [],
        kitGroups: new Map(),
        measurements: [],
      };
      drafts.set(key, draft);
    }
    return draft;
  };

  let totalPending = 0;

  // 1. Pending location regions (zones)
  for (const z of project.zones) {
    if (z.ai !== "suggested") continue;
    totalPending += 1;
    ensureDraft(z.locationId).zones.push(z);
  }

  // 2. Group linked kit measurements first so one kit run never splits across two locals
  const pendingMeasurements = project.measurements.filter((m) => m.ai === "suggested");
  totalPending += pendingMeasurements.length;

  const groupedByLink = new Map<string, Measurement[]>();
  const unlinked: Measurement[] = [];
  for (const m of pendingMeasurements) {
    if (m.linkId) {
      const list = groupedByLink.get(m.linkId) ?? [];
      list.push(m);
      groupedByLink.set(m.linkId, list);
    } else {
      unlinked.push(m);
    }
  }

  for (const [linkId, members] of groupedByLink) {
    const first = members[0];
    const firstItem = itemsById.get(first.itemId);
    const zone = firstItem ? zoneOf(project, first, firstItem.kind) : null;
    const draft = ensureDraft(zone?.locationId ?? null);
    draft.kitGroups.set(linkId, members);
  }

  for (const m of unlinked) {
    const item = itemsById.get(m.itemId);
    if (!item) continue;
    const zone = zoneOf(project, m, item.kind);
    ensureDraft(zone?.locationId ?? null).measurements.push(m);
  }

  const sections: AiReviewSection[] = [];

  for (const draft of drafts.values()) {
    const loc = draft.locationId ? locationOf(project, draft.locationId) : undefined;
    const allRegionsOfLoc = draft.locationId
      ? project.zones.filter((z) => z.locationId === draft.locationId)
      : [];
    const isNewLocation =
      allRegionsOfLoc.length > 0 && allRegionsOfLoc.every((z) => z.ai === "suggested");

    const parts: AiReviewPart[] = [];

    // Part A: Pending location outline(s)
    if (draft.zones.length > 0 && draft.locationId) {
      const entries: AiReviewZoneEntry[] = draft.zones.map((z) => ({
        id: z.id,
        drawingId: z.drawingId,
        drawingName: drawingNameOf(project, z.drawingId),
        page: z.page,
        repeat: z.repeat ?? 1,
        box: boxWithMinExtent(z.points),
      }));
      const pages = Array.from(new Set(entries.map((e) => e.page + 1))).sort((a, b) => a - b);
      const maxRepeat = Math.max(...entries.map((e) => e.repeat));
      const summaryParts = [
        entries.length === 1 ? "1 contorno" : `${entries.length} contornos`,
        `Pág. ${pages.join(", ")}`,
        ...(maxRepeat > 1 ? [`×${maxRepeat}`] : []),
      ];
      parts.push({
        kind: "zone",
        key: `zone:${draft.locationId}`,
        locationId: draft.locationId,
        title: isNewLocation ? "Novo contorno do local" : "Contorno do local",
        ids: entries.map((e) => e.id),
        summary: summaryParts.join(" · "),
        entries,
        focusTarget: focusForItems(entries, project.activeDrawingId),
      });
    }

    // Part B: Pending kit runs grouped by kitId (or linkId for custom groups)
    const kitBuckets = new Map<string, { kitId: string | null; runs: AiReviewKitRun[] }>();
    for (const [linkId, members] of draft.kitGroups) {
      const first = members[0];
      const kitId = first.kitId ?? null;
      const kit = kitId ? kitsById.get(kitId) : undefined;
      const bucketKey = kitId ? `kit:${kitId}` : `group:${linkId}`;
      const bucket = kitBuckets.get(bucketKey) ?? { kitId, runs: [] };
      const firstItem = itemsById.get(first.itemId);
      const zone = firstItem ? zoneOf(project, first, firstItem.kind) : null;
      const isLinear = kit
        ? kitMode(kit) === "linear"
        : members.some((m) => itemsById.get(m.itemId)?.kind === "linear");
      const scale = pageScale(project, first.drawingId, first.page);
      const rep = repeatOf(project, first, isLinear ? "linear" : "count", zone);
      const vertical = first.vertical ?? 0;

      let qtyLabel: string;
      let unscaled = false;
      if (isLinear) {
        const base = measurementQty(first, "linear", scale);
        if (base === null) {
          qtyLabel = "sem escala";
          unscaled = true;
        } else {
          qtyLabel = formatQty("linear", (base + vertical) * rep, project.unit);
        }
      } else {
        qtyLabel = formatQty("count", rep, project.unit);
      }

      const memberViews: AiReviewKitMember[] = members.map((m) => {
        const it = itemsById.get(m.itemId);
        const q = it
          ? formatRunQty(project, m, it, zone)
          : { label: "—", qty: null, unscaled: false };
        return {
          id: m.id,
          itemId: m.itemId,
          itemName: it?.name ?? "Item",
          color: it?.color ?? "#8b5cf6",
          qtyLabel: q.label,
        };
      });

      bucket.runs.push({
        linkId,
        ids: members.map((m) => m.id),
        drawingId: first.drawingId,
        drawingName: drawingNameOf(project, first.drawingId),
        page: first.page,
        label: runLabel(first, catalog.kits),
        qtyLabel,
        unscaled,
        vertical,
        repeat: first.repeat ?? 1,
        isLinear,
        members: memberViews,
        box: boxWithMinExtent(first.points),
      });
      kitBuckets.set(bucketKey, bucket);
    }

    for (const [bucketKey, bucket] of kitBuckets) {
      const kit = bucket.kitId ? kitsById.get(bucket.kitId) : undefined;
      const ids = bucket.runs.flatMap((r) => r.ids);
      const isLinear = bucket.runs.some((r) => r.isLinear);
      const materialCount = bucket.runs[0]?.members.length ?? 0;
      const summaryPieces = [
        bucket.runs.length === 1
          ? isLinear
            ? "1 trecho"
            : "1 conjunto"
          : `${bucket.runs.length} ${isLinear ? "trechos" : "conjuntos"}`,
        ...(bucket.runs.length === 1 ? [bucket.runs[0].qtyLabel] : []),
        `${materialCount} ${materialCount === 1 ? "material" : "materiais"}`,
      ];
      parts.push({
        kind: "kit",
        key: bucketKey,
        kitId: bucket.kitId,
        title: kit?.name ?? "Kit agrupado",
        ids,
        summary: summaryPieces.join(" · "),
        isLinear,
        runs: bucket.runs,
        focusTarget: focusForItems(bucket.runs, project.activeDrawingId),
      });
    }

    // Part C: Duct runs, VRF runs, and regular items grouped by itemId
    const byItem = new Map<string, Measurement[]>();
    for (const m of draft.measurements) {
      const list = byItem.get(m.itemId) ?? [];
      list.push(m);
      byItem.set(m.itemId, list);
    }

    for (const [itemId, ms] of byItem) {
      const item = itemsById.get(itemId);
      if (!item) continue;

      const entries: AiReviewMeasurementEntry[] = [];
      let totalQty = 0;
      let unscaled = 0;

      for (const m of ms) {
        const zone = zoneOf(project, m, item.kind);
        const q = formatRunQty(project, m, item, zone);
        if (q.unscaled) unscaled += 1;
        else if (q.qty !== null) totalQty += q.qty;

        let detail: string | undefined;
        if (item.derived === "duct" && m.duct) {
          detail = `${ductLabel(m.duct)} · ${INSULATION_LABELS[m.duct.insulation]} · ${FLANGE_LABELS[m.duct.flange]}`;
        } else if (item.derived === "vrf" && m.vrf) {
          detail = vrfTag(m.vrf, item.vrf?.hp ?? 0);
        }

        entries.push({
          id: m.id,
          itemId: item.id,
          drawingId: m.drawingId,
          drawingName: drawingNameOf(project, m.drawingId),
          page: m.page,
          label: m.label,
          detail,
          qtyLabel: q.label,
          unscaled: q.unscaled,
          vertical: m.vertical ?? 0,
          repeat: m.repeat ?? 1,
          system: m.system,
          box: boxWithMinExtent(m.points),
        });
      }

      const discipline =
        ms.length === 1 ? markingSheet(project, ms[0], item) : item.system || project.system || "";
      const focusTarget = focusForItems(entries, project.activeDrawingId);

      if (item.derived === "duct") {
        const lenLabel =
          unscaled === entries.length ? "sem escala" : formatQty("linear", totalQty, project.unit);
        parts.push({
          kind: "duct",
          key: `duct:${item.id}`,
          itemId: item.id,
          title: item.name,
          color: item.color,
          discipline,
          ids: entries.map((e) => e.id),
          summary: `${entries.length} ${entries.length === 1 ? "trecho" : "trechos"} · ${lenLabel}`,
          entries,
          focusTarget,
        });
      } else if (item.derived === "vrf") {
        const lenLabel =
          unscaled === entries.length ? "sem escala" : formatQty("linear", totalQty, project.unit);
        parts.push({
          kind: "vrf",
          key: `vrf:${item.id}`,
          itemId: item.id,
          title: item.name,
          color: item.color,
          discipline,
          ids: entries.map((e) => e.id),
          summary: `${entries.length} ${entries.length === 1 ? "trecho" : "trechos"} · ${lenLabel}`,
          entries,
          focusTarget,
        });
      } else {
        const qtySummary =
          unscaled === entries.length
            ? `${entries.length} ${entries.length === 1 ? "marcação" : "marcações"} · sem escala`
            : unscaled > 0
              ? `${formatItemQty(item, totalQty, project.unit)} (+${unscaled} s/ escala)`
              : formatItemQty(item, totalQty, project.unit);
        parts.push({
          kind: "item",
          key: `item:${item.id}`,
          itemId: item.id,
          itemKind: item.kind,
          title: item.name,
          color: item.color,
          discipline,
          ids: entries.map((e) => e.id),
          summary: qtySummary,
          unscaled,
          entries,
          focusTarget,
        });
      }
    }

    // Stable part ordering inside each local: zone -> items -> kits -> ducts -> vrf
    const kindOrder: Record<AiReviewPart["kind"], number> = {
      zone: 0,
      item: 1,
      kit: 2,
      duct: 3,
      vrf: 4,
    };
    parts.sort(
      (a, b) =>
        kindOrder[a.kind] - kindOrder[b.kind] ||
        a.title.localeCompare(b.title, "pt-BR", { numeric: true }),
    );

    const ids = parts.flatMap((p) => p.ids);
    if (ids.length === 0) continue;

    // Prefer focusing the location's existing/pending zone polygon; fall back to pending markings.
    const zoneFocusItems = allRegionsOfLoc.map((z) => ({
      drawingId: z.drawingId,
      page: z.page,
      box: boxWithMinExtent(z.points),
    }));
    const partFocusItems = parts
      .map((p) => p.focusTarget)
      .filter((t): t is AiFocusTarget => t !== null);
    const sectionFocus =
      focusForItems(zoneFocusItems, project.activeDrawingId) ??
      focusForItems(partFocusItems, project.activeDrawingId);

    sections.push({
      key: draft.key,
      locationId: draft.locationId,
      name: loc?.name ?? "Sem local",
      color: loc?.color ?? UNLOCATED_COLOR,
      isNewLocation,
      pendingCount: ids.length,
      ids,
      parts,
      primaryDrawingId: sectionFocus?.drawingId ?? null,
      primaryPage: sectionFocus?.page ?? 0,
      focusTarget: sectionFocus,
    });
  }

  // Sort sections: located first (active drawing first, then drawing order, page, name),
  // then "Sem local" always last.
  sections.sort((a, b) => {
    if ((a.locationId === null) !== (b.locationId === null)) {
      return a.locationId === null ? 1 : -1;
    }
    const aActive = a.primaryDrawingId === project.activeDrawingId ? 0 : 1;
    const bActive = b.primaryDrawingId === project.activeDrawingId ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    const aIdx = a.primaryDrawingId ? (drawingIndex.get(a.primaryDrawingId) ?? 999) : 999;
    const bIdx = b.primaryDrawingId ? (drawingIndex.get(b.primaryDrawingId) ?? 999) : 999;
    if (aIdx !== bIdx) return aIdx - bIdx;
    if (a.primaryPage !== b.primaryPage) return a.primaryPage - b.primaryPage;
    return a.name.localeCompare(b.name, "pt-BR", { numeric: true });
  });

  return { totalPending, sections };
}
