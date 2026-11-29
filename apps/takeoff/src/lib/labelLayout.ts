/**
 * Screen-space label positioning and decluttering for the takeoff viewer canvas.
 *
 * Unlike the cutout report (`lib/report/labels.ts`, PDF points, y-up), the live canvas works in
 * CSS pixels (y-down) at interactive frame rates and can show dozens of markings packed into one
 * room. Each label gets a set of candidate positions around its geometry (along segments, beside
 * runs, mirrored around symbols, or along zone edges) and picks the lowest-cost spot against
 * already-placed labels, count symbols and the viewport edge. In `"auto"` mode, a label that
 * still collides first tries a shorter compact form, and if no collision-free spot exists at the
 * current zoom it is hidden until the user zooms in, hovers or selects it.
 *
 * Pure: no DOM, no Canvas; the caller supplies a text-width measurer.
 */
import {
  type Box,
  bbox,
  closestOnSegment,
  dist,
  type Pt,
  pointInPolygon,
  polygonCentroid,
  polylineLength,
} from "./geom";
import type { Kind } from "./units";

/** How labels are shown on the drawing canvas. */
export type LabelMode = "auto" | "all" | "hover" | "off";

/** Font size preset for canvas labels. */
export type LabelSizePreset = "sm" | "md" | "lg";

export interface LabelMetrics {
  fontPx: number;
  padX: number;
  h: number;
  radius: number;
}

export const LABEL_METRICS: Record<LabelSizePreset, LabelMetrics> = {
  sm: { fontPx: 9.5, padX: 5, h: 15, radius: 3.5 },
  md: { fontPx: 11, padX: 6, h: 18, radius: 4 },
  lg: { fontPx: 12.5, padX: 7, h: 21, radius: 4.5 },
};

export type LabelGeometry =
  | { kind: "polyline"; points: readonly Pt[] }
  | { kind: "polygon"; points: readonly Pt[]; anchor: Pt }
  | { kind: "zone"; points: readonly Pt[]; box: Box }
  | { kind: "symbol"; at: Pt; offset: Pt; beside: boolean }
  | { kind: "ring"; at: Pt; offset: Pt };

export interface LabelRequest {
  id: string;
  /** Full text shown when space allows, and always on hover or selection. */
  text: string;
  /** Shorter text used when compact mode is active or as an auto-mode fallback before hiding. */
  compactText?: string;
  color: string;
  geometry: LabelGeometry;
  /** Priority tier: lower numbers are placed first (0 = hover, 1 = selected, 2 = active, 3 = mark, 4 = zone). */
  priority: number;
  /** Zoom-invariant tie-breaker within a priority tier (smaller span first so long runs slide to free stretches). */
  order: number;
  /** Always shown with full text regardless of collisions (hovered or selected). */
  pinned: boolean;
  hover?: boolean;
  selected?: boolean;
  /** Opacity multiplier (e.g. zoneOpacity or outside-filter dimming). */
  alpha?: number;
  /** Dimmed outside-filter marking: skipped in `"auto"` mode unless pinned. */
  dimmed?: boolean;
  /** Keep a label hovered directly on its pill anchored near that spot so expanding does not jump away. */
  stickyCenter?: Pt;
}

export interface PlacedLabel {
  id: string;
  text: string;
  color: string;
  center: Pt;
  box: Box;
  /** Anchor point on the marking when the label was displaced far enough to warrant a leader line. */
  leaderTo?: Pt;
  hover: boolean;
  selected: boolean;
  alpha: number;
  compact: boolean;
}

export interface LayoutOptions {
  mode: LabelMode;
  compact: boolean;
  metrics: LabelMetrics;
  viewport: Box;
  /** Screen-space boxes of count symbols and AI badges to avoid covering when possible. */
  obstacles?: readonly Box[];
  /** Returns the rendered width of `text` in CSS pixels (without horizontal pill padding). */
  measureText: (text: string) => number;
}

export interface LayoutResult {
  /** Placed labels ordered back-to-front for painting (regular, selected, hovered on top). */
  placed: PlacedLabel[];
  /** Eligible labels considered on this frame (excluding dimmed items in auto mode). */
  total: number;
  /** Labels suppressed in `"auto"` mode because no collision-free spot existed at this zoom. */
  hidden: number;
}

interface Candidate {
  center: Pt;
  anchor: Pt;
  /** Ring index: 0 = on geometry / natural spot, 1 = beside / mirrored, 2 = stepped further out. */
  ring: number;
}

const LABEL_GAP = 6;
const VIEWPORT_PAD = 4;
const LABEL_WEIGHT = 120;
const OUTSIDE_WEIGHT = 25;
const OBSTACLE_WEIGHT = 20;
const RING_PENALTY = 12;
const INDEX_PENALTY = 0.5;
const MAX_OUTSIDE_RATIO = 0.25;

const truncate = (s: string, max: number): string =>
  s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;

/**
 * Produces a shorter, still-informative label for crowded views, or `undefined` when `fullText`
 * is already minimal.
 *
 * Examples:
 * - `"Cond. 4 HP · Linha principal SSC-05 · 22.45 m"` → `"Cond. 4 HP · 22.45 m"`
 * - `"Evap. 0,8 HP · SS-04A · 6.23 m"` → `"SS-04A · 6.23 m"`
 * - `"50×30 · INSUF. ANTE CÂMARA · 1.27 m"` → `"50×30 · 1.27 m"`
 * - `"VE-01 · 1.200 m³/h"` → `"VE-01"`
 */
export function compactLabelText(
  fullText: string,
  parts?: { tag?: string; label?: string; kind?: Kind },
): string | undefined {
  const tag = parts?.tag?.trim() || undefined;
  const label = parts?.label?.trim() || undefined;
  const kind = parts?.kind;

  if (kind === "count") {
    if (fullText.length <= 14) return undefined;
    const first = fullText.split(" · ")[0]?.trim();
    if (first && first.length >= 2 && first.length <= 14 && first !== fullText) return first;
    return truncate(fullText, 14);
  }

  // Strip " · sem escala" on unscaled linear/area measurements
  const cleanFull = fullText.replace(" · sem escala", "");
  if (cleanFull !== fullText && !tag && !label) return cleanFull;

  // Separate trailing quantity from prefix ("tag · label · qty")
  const prefix = [tag, label].filter((s): s is string => !!s).join(" · ");
  const qty =
    prefix && cleanFull.startsWith(`${prefix} · `) ? cleanFull.slice(prefix.length + 3) : undefined;

  if (qty) {
    const shortQty = qty.replace(/ \+ [\d.,]+ \w+ vert\./, "+v");
    if (tag && label) {
      // Keep short identifiers like "SS-04A" or "Tronco SS-04"; otherwise prefer the compact tag ("50×30", "Cond. 4 HP").
      const chosen = label.length <= 12 && label.length <= tag.length + 2 ? label : tag;
      const out = `${chosen} · ${shortQty}`;
      return out.length < fullText.length ? out : undefined;
    }
    if (label) {
      const out = label.length > 12 ? `${truncate(label, 12)} · ${shortQty}` : shortQty;
      return out.length < fullText.length ? out : undefined;
    }
    if (tag && shortQty !== qty) {
      return `${tag} · ${shortQty}`;
    }
  }

  if (cleanFull.length > 22) return truncate(cleanFull, 20);
  return cleanFull !== fullText ? cleanFull : undefined;
}

/** Compact label for a location zone: just its name (truncated if very long), without the area. */
export function compactZoneText(name: string | null, fullText: string): string | undefined {
  if (!name) return undefined;
  const compact = truncate(name.trim(), 18);
  return compact.length < fullText.length ? compact : undefined;
}

export const centeredBox = (c: Pt, w: number, h: number): Box => ({
  minX: c.x - w / 2,
  minY: c.y - h / 2,
  maxX: c.x + w / 2,
  maxY: c.y + h / 2,
});

const padBox = (b: Box, p: number): Box => ({
  minX: b.minX - p,
  minY: b.minY - p,
  maxX: b.maxX + p,
  maxY: b.maxY + p,
});

export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return w > 0 && h > 0 ? w * h : 0;
}

const ptInBox = (p: Pt, b: Box): boolean =>
  p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

/** Closest point on `box`'s boundary (or interior) to `p`. */
export function closestPointOnBox(box: Box, p: Pt): Pt {
  return {
    x: Math.max(box.minX, Math.min(box.maxX, p.x)),
    y: Math.max(box.minY, Math.min(box.maxY, p.y)),
  };
}

/** Unit normal in screen space (y-down) oriented upward (`ny <= 0`) when horizontal. */
function segmentNormal(a: Pt, b: Pt): Pt {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: 0, y: -1 };
  const ux = dx / len;
  const uy = dy / len;
  // Screen y-down: for dx >= 0, (uy, -ux) points up (negative y)
  return ux >= 0 ? { x: uy, y: -ux } : { x: -uy, y: ux };
}

/** Point at fraction `t` along a polyline with the unit normal of its segment (screen space, y-down). */
function samplePolyline(pts: readonly Pt[], t: number): { p: Pt; n: Pt } {
  const lens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = dist(pts[i - 1], pts[i]);
    lens.push(l);
    total += l;
  }
  let target = Math.max(0, Math.min(1, t)) * total;
  for (let i = 1; i < pts.length; i++) {
    const l = lens[i - 1];
    if (target <= l || i === pts.length - 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const k = l > 0 ? Math.max(0, Math.min(1, target / l)) : 0;
      return {
        p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k },
        n: segmentNormal(a, b),
      };
    }
    target -= l;
  }
  return { p: pts[0], n: { x: 0, y: -1 } };
}

/** Liang-Barsky segment clip against an axis-aligned box; returns clipped endpoints or null. */
function clipSegment(a: Pt, b: Pt, box: Box): [Pt, Pt] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: [number, number][] = [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ];
}

function polylineCandidates(pts: readonly Pt[], w: number, h: number, viewport: Box): Candidate[] {
  if (pts.length === 0) return [];
  if (pts.length === 1) {
    const p = pts[0];
    return [{ center: p, anchor: p, ring: 0 }];
  }

  const totalLen = polylineLength(pts);
  const samples: { p: Pt; n: Pt }[] = [];
  const pushSample = (s: { p: Pt; n: Pt }, minDist = 12) => {
    for (const prev of samples) {
      if (dist(prev.p, s.p) < minDist) return;
    }
    samples.push(s);
  };

  // Standard fractions along the full run
  const baseTs = totalLen >= 40 ? [0.5, 0.35, 0.65, 0.2, 0.8] : [0.5];
  for (const t of baseTs) {
    const s = samplePolyline(pts, t);
    if (ptInBox(s.p, viewport)) pushSample(s);
  }

  // Midpoints of longer individual segments (helps L-shaped runs slide to an unobstructed leg)
  if (pts.length > 2) {
    const segs: { mid: Pt; n: Pt; len: number }[] = [];
    for (let i = 1; i < pts.length; i++) {
      const len = dist(pts[i - 1], pts[i]);
      if (len < 32) continue;
      const mid = { x: (pts[i - 1].x + pts[i].x) / 2, y: (pts[i - 1].y + pts[i].y) / 2 };
      if (ptInBox(mid, viewport)) segs.push({ mid, n: segmentNormal(pts[i - 1], pts[i]), len });
    }
    segs.sort((a, b) => b.len - a.len);
    for (const seg of segs.slice(0, 4)) pushSample({ p: seg.mid, n: seg.n }, 18);
  }

  // If the user is zoomed tightly onto part of a long run whose midpoint is off-screen, sample the longest visible clipped stretch
  if (samples.length === 0) {
    let bestClip: { mid: Pt; n: Pt; len: number } | null = null;
    for (let i = 1; i < pts.length; i++) {
      const clipped = clipSegment(pts[i - 1], pts[i], viewport);
      if (!clipped) continue;
      const len = dist(clipped[0], clipped[1]);
      if (!bestClip || len > bestClip.len) {
        bestClip = {
          mid: { x: (clipped[0].x + clipped[1].x) / 2, y: (clipped[0].y + clipped[1].y) / 2 },
          n: segmentNormal(clipped[0], clipped[1]),
          len,
        };
      }
    }
    if (bestClip) samples.push({ p: bestClip.mid, n: bestClip.n });
    else samples.push(samplePolyline(pts, 0.5));
  }

  const out: Candidate[] = [];
  // Ring 0: directly on the run
  for (const s of samples) out.push({ center: s.p, anchor: s.p, ring: 0 });

  // Ring 1: beside the run (above/below for horizontal, left/right for vertical)
  const besideSamples = samples.slice(0, 4);
  for (const s of besideSamples) {
    const d1 = (Math.abs(s.n.x) * w + Math.abs(s.n.y) * h) / 2 + 6;
    out.push(
      { center: { x: s.p.x + s.n.x * d1, y: s.p.y + s.n.y * d1 }, anchor: s.p, ring: 1 },
      { center: { x: s.p.x - s.n.x * d1, y: s.p.y - s.n.y * d1 }, anchor: s.p, ring: 1 },
    );
  }

  // Short runs benefit from cardinal offsets around the midpoint (sliding along a 15px run barely moves)
  if (totalLen < 45) {
    const mid = samples[0].p;
    const dx = w / 2 + 12;
    const dy = h + 7;
    out.push(
      { center: { x: mid.x, y: mid.y - dy }, anchor: mid, ring: 1 },
      { center: { x: mid.x, y: mid.y + dy }, anchor: mid, ring: 1 },
      { center: { x: mid.x + dx, y: mid.y }, anchor: mid, ring: 1 },
      { center: { x: mid.x - dx, y: mid.y }, anchor: mid, ring: 1 },
    );
  }

  // Ring 2: stepped further out along the normal (drawn with a subtle leader line)
  for (const s of samples.slice(0, 3)) {
    const d2 = (Math.abs(s.n.x) * w + Math.abs(s.n.y) * h) / 2 + 6 + h + 6;
    out.push(
      { center: { x: s.p.x + s.n.x * d2, y: s.p.y + s.n.y * d2 }, anchor: s.p, ring: 2 },
      { center: { x: s.p.x - s.n.x * d2, y: s.p.y - s.n.y * d2 }, anchor: s.p, ring: 2 },
    );
  }

  return out;
}

function symbolCandidates(at: Pt, offset: Pt, beside: boolean, w: number, h: number): Candidate[] {
  const ox = Math.abs(offset.x);
  const oy = Math.abs(offset.y);
  const dx = ox + (beside ? w / 2 : 0);
  const sy = offset.y <= 0 ? -1 : 1;
  const sx = offset.x >= 0 ? 1 : -1;
  const stepY = h + 5;
  return [
    // Preferred spot and its three mirror quadrants (ring 0/1)
    { center: { x: at.x + sx * dx, y: at.y + sy * oy }, anchor: at, ring: 0 },
    { center: { x: at.x + sx * dx, y: at.y - sy * oy }, anchor: at, ring: 1 },
    { center: { x: at.x - sx * dx, y: at.y + sy * oy }, anchor: at, ring: 1 },
    { center: { x: at.x - sx * dx, y: at.y - sy * oy }, anchor: at, ring: 1 },
    // Directly above and below the symbol
    { center: { x: at.x, y: at.y - 14 - h / 2 }, anchor: at, ring: 1 },
    { center: { x: at.x, y: at.y + 14 + h / 2 }, anchor: at, ring: 1 },
    // Ring 2: stepped vertically out (drawn with leader line)
    { center: { x: at.x + sx * dx, y: at.y + sy * (oy + stepY) }, anchor: at, ring: 2 },
    { center: { x: at.x + sx * dx, y: at.y - sy * (oy + stepY) }, anchor: at, ring: 2 },
    { center: { x: at.x - sx * dx, y: at.y + sy * (oy + stepY) }, anchor: at, ring: 2 },
    { center: { x: at.x - sx * dx, y: at.y - sy * (oy + stepY) }, anchor: at, ring: 2 },
  ];
}

function ringCandidates(at: Pt, offset: Pt, w: number, h: number): Candidate[] {
  const dy = Math.max(Math.abs(offset.y), 16 + h / 2);
  const dx = 15 + w / 2;
  return [
    { center: { x: at.x, y: at.y + dy }, anchor: at, ring: 0 },
    { center: { x: at.x, y: at.y - dy }, anchor: at, ring: 1 },
    { center: { x: at.x + dx, y: at.y }, anchor: at, ring: 1 },
    { center: { x: at.x - dx, y: at.y }, anchor: at, ring: 1 },
  ];
}

function polygonCandidates(
  pts: readonly Pt[],
  anchor: Pt,
  w: number,
  h: number,
  viewport: Box,
): Candidate[] {
  const dy = h + 5;
  const dx = w / 2 + 12;
  const out: Candidate[] = [
    { center: anchor, anchor, ring: 0 },
    { center: { x: anchor.x, y: anchor.y - dy }, anchor, ring: 1 },
    { center: { x: anchor.x, y: anchor.y + dy }, anchor, ring: 1 },
    { center: { x: anchor.x + dx, y: anchor.y }, anchor, ring: 1 },
    { center: { x: anchor.x - dx, y: anchor.y }, anchor, ring: 1 },
    { center: { x: anchor.x, y: anchor.y - 2 * dy }, anchor, ring: 2 },
    { center: { x: anchor.x, y: anchor.y + 2 * dy }, anchor, ring: 2 },
  ];

  // When zoomed into an area whose centroid is off-screen, add an in-viewport candidate
  if (!ptInBox(anchor, viewport) && pts.length >= 3) {
    const b = bbox(pts);
    const visMinX = Math.max(b.minX, viewport.minX + w / 2);
    const visMaxX = Math.min(b.maxX, viewport.maxX - w / 2);
    const visMinY = Math.max(b.minY, viewport.minY + h / 2);
    const visMaxY = Math.min(b.maxY, viewport.maxY - h / 2);
    const rawMinX = Math.max(b.minX, viewport.minX);
    const rawMaxX = Math.min(b.maxX, viewport.maxX);
    const rawMinY = Math.max(b.minY, viewport.minY);
    const rawMaxY = Math.min(b.maxY, viewport.maxY);
    if (rawMaxX > rawMinX && rawMaxY > rawMinY) {
      const visCenter: Pt = {
        x: visMaxX >= visMinX ? (visMinX + visMaxX) / 2 : (rawMinX + rawMaxX) / 2,
        y: visMaxY >= visMinY ? (visMinY + visMaxY) / 2 : (rawMinY + rawMaxY) / 2,
      };
      if (pointInPolygon(visCenter, pts)) {
        out.push({ center: visCenter, anchor: visCenter, ring: 1 });
      } else {
        // Concave polygon whose visible bbox center lies outside: pick midpoint of longest visible edge
        let bestEdge: { mid: Pt; len: number } | null = null;
        for (let i = 0; i < pts.length; i++) {
          const clipped = clipSegment(pts[i], pts[(i + 1) % pts.length], viewport);
          if (!clipped) continue;
          const len = dist(clipped[0], clipped[1]);
          if (!bestEdge || len > bestEdge.len) {
            bestEdge = {
              mid: { x: (clipped[0].x + clipped[1].x) / 2, y: (clipped[0].y + clipped[1].y) / 2 },
              len,
            };
          }
        }
        if (bestEdge) out.push({ center: bestEdge.mid, anchor: bestEdge.mid, ring: 1 });
      }
    }
  }
  return out;
}

function zoneCandidates(
  pts: readonly Pt[],
  box: Box,
  w: number,
  h: number,
  viewport: Box,
): Candidate[] {
  const midX = (box.minX + box.maxX) / 2;
  const topY = box.minY + h / 2 + 6;
  const botY = box.maxY - h / 2 - 6;
  const leftX = box.minX + w / 2 + 8;
  const rightX = box.maxX - w / 2 - 8;
  const centroid = polygonCentroid(pts);
  const anchor = { x: midX, y: topY };

  const out: Candidate[] = [
    { center: { x: midX, y: topY }, anchor, ring: 0 },
    { center: { x: leftX, y: topY }, anchor, ring: 1 },
    { center: { x: rightX, y: topY }, anchor, ring: 1 },
    { center: { x: midX, y: botY }, anchor, ring: 1 },
    { center: { x: leftX, y: botY }, anchor, ring: 1 },
    { center: { x: rightX, y: botY }, anchor, ring: 1 },
    { center: centroid, anchor, ring: 1 },
    { center: { x: midX, y: box.minY - h / 2 - 5 }, anchor, ring: 2 },
  ];

  // When zoomed into a large zone whose top edge is scrolled above the viewport, add a visible top spot
  if (box.minY < viewport.minY && box.maxY > viewport.minY + h + 16) {
    const visMinX = Math.max(box.minX, viewport.minX);
    const visMaxX = Math.min(box.maxX, viewport.maxX);
    if (visMaxX > visMinX) {
      out.push({
        center: { x: (visMinX + visMaxX) / 2, y: viewport.minY + h / 2 + 8 },
        anchor,
        ring: 1,
      });
    }
  }
  return out;
}

function candidatesFor(g: LabelGeometry, w: number, h: number, viewport: Box): Candidate[] {
  switch (g.kind) {
    case "polyline":
      return polylineCandidates(g.points, w, h, viewport);
    case "symbol":
      return symbolCandidates(g.at, g.offset, g.beside, w, h);
    case "ring":
      return ringCandidates(g.at, g.offset, w, h);
    case "polygon":
      return polygonCandidates(g.points, g.anchor, w, h, viewport);
    case "zone":
      return zoneCandidates(g.points, g.box, w, h, viewport);
  }
}

function leaderPoint(geometry: LabelGeometry, box: Box, anchor: Pt): Pt | undefined {
  if (geometry.kind === "zone") return undefined;
  const edge = closestPointOnBox(box, anchor);
  const gap = dist(edge, anchor);
  const threshold = geometry.kind === "symbol" || geometry.kind === "ring" ? 16 : 10;
  return gap > threshold ? anchor : undefined;
}

function pickCandidate(
  candidates: readonly Candidate[],
  w: number,
  h: number,
  placedBoxes: readonly Box[],
  obstacles: readonly Box[],
  bounds: Box,
  requireClean: boolean,
): { center: Pt; box: Box; anchor: Pt; cost: number } | undefined {
  const area = w * h;
  let best: { center: Pt; box: Box; anchor: Pt; cost: number } | undefined;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    const box = centeredBox(cand.center, w, h);
    const padded = padBox(box, LABEL_GAP / 2);

    let labelOverlap = 0;
    for (const pb of placedBoxes) {
      labelOverlap += overlapArea(padded, pb);
      if (requireClean && labelOverlap > 0) break;
    }
    if (requireClean && labelOverlap > 0) continue;

    const outsideArea = area - overlapArea(box, bounds);
    if (requireClean && area > 0 && outsideArea / area > MAX_OUTSIDE_RATIO) continue;

    let obstacleOverlap = 0;
    for (const ob of obstacles) obstacleOverlap += overlapArea(box, ob);

    const cost =
      labelOverlap * LABEL_WEIGHT +
      outsideArea * OUTSIDE_WEIGHT +
      obstacleOverlap * OBSTACLE_WEIGHT +
      cand.ring * RING_PENALTY +
      i * INDEX_PENALTY;

    if (!best || cost < best.cost - 1e-6) {
      best = { center: cand.center, box, anchor: cand.anchor, cost };
      // Early exit on a spotless primary spot
      if (labelOverlap === 0 && outsideArea === 0 && obstacleOverlap === 0 && cand.ring === 0) {
        break;
      }
    }
  }
  return best;
}

function closestOnPolyline(pts: readonly Pt[], p: Pt): Pt {
  if (pts.length === 0) return p;
  if (pts.length === 1) return pts[0];
  let best = pts[0];
  let bestD = Number.POSITIVE_INFINITY;
  for (let i = 1; i < pts.length; i++) {
    const q = closestOnSegment(p, pts[i - 1], pts[i]).pt;
    const d = dist(p, q);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}

/**
 * Lays out labels in screen space according to `opts.mode`.
 * Returns placed labels sorted back-to-front for drawing, plus counts of eligible and hidden labels.
 */
export function layoutLabels(requests: readonly LabelRequest[], opts: LayoutOptions): LayoutResult {
  if (opts.mode === "off" || requests.length === 0) {
    return { placed: [], total: 0, hidden: 0 };
  }

  const bounds: Box = {
    minX: opts.viewport.minX + VIEWPORT_PAD,
    minY: opts.viewport.minY + VIEWPORT_PAD,
    maxX: opts.viewport.maxX - VIEWPORT_PAD,
    maxY: opts.viewport.maxY - VIEWPORT_PAD,
  };
  const obstacles = opts.obstacles ?? [];
  const h = opts.metrics.h;
  const padX = opts.metrics.padX;
  const widthOf = (text: string) => opts.measureText(text) + padX * 2;

  const eligible = requests.filter((r) => {
    if (opts.mode === "hover") return r.pinned;
    if (opts.mode === "auto" && r.dimmed && !r.pinned) return false;
    return true;
  });

  // Deterministic priority order: hover (0), selected (1), active item (2), marks (3), zones (4).
  // Within a tier, smaller page-space span goes first so long runs slide to open stretches.
  const ordered = eligible
    .map((req, idx) => ({ req, idx }))
    .sort((a, b) => a.req.priority - b.req.priority || a.req.order - b.req.order || a.idx - b.idx);

  const placedBoxes: Box[] = [];
  const placed: PlacedLabel[] = [];
  let hidden = 0;

  for (const { req } of ordered) {
    const useCompactFirst = opts.compact && !req.pinned && !!req.compactText;
    const primaryText = useCompactFirst ? (req.compactText ?? req.text) : req.text;
    const primaryW = widthOf(primaryText);

    // Sticky hover: keep the label under the cursor where it was hovered so expanding never jumps
    if (req.hover && req.stickyCenter) {
      const clamped: Pt = {
        x: Math.max(
          bounds.minX + primaryW / 2,
          Math.min(bounds.maxX - primaryW / 2, req.stickyCenter.x),
        ),
        y: Math.max(bounds.minY + h / 2, Math.min(bounds.maxY - h / 2, req.stickyCenter.y)),
      };
      const box = centeredBox(clamped, primaryW, h);
      const anchor =
        req.geometry.kind === "polyline"
          ? closestOnPolyline(req.geometry.points, clamped)
          : req.geometry.kind === "polygon"
            ? req.geometry.anchor
            : req.geometry.kind === "zone"
              ? clamped
              : req.geometry.at;
      placedBoxes.push(padBox(box, LABEL_GAP / 2));
      placed.push({
        id: req.id,
        text: primaryText,
        color: req.color,
        center: clamped,
        box,
        leaderTo: leaderPoint(req.geometry, box, anchor),
        hover: true,
        selected: !!req.selected,
        alpha: 1,
        compact: false,
      });
      continue;
    }

    const requireClean = opts.mode === "auto" && !req.pinned;
    let chosenText = primaryText;
    let chosenCompact = useCompactFirst;
    let spot = pickCandidate(
      candidatesFor(req.geometry, primaryW, h, bounds),
      primaryW,
      h,
      placedBoxes,
      obstacles,
      bounds,
      requireClean,
    );

    // Auto-mode fallback: before hiding a crowded long label, try its compact version
    if (
      !spot &&
      requireClean &&
      !useCompactFirst &&
      req.compactText &&
      req.compactText !== req.text
    ) {
      const compactW = widthOf(req.compactText);
      const fallback = pickCandidate(
        candidatesFor(req.geometry, compactW, h, bounds),
        compactW,
        h,
        placedBoxes,
        obstacles,
        bounds,
        true,
      );
      if (fallback) {
        spot = fallback;
        chosenText = req.compactText;
        chosenCompact = true;
      }
    }

    if (!spot) {
      hidden++;
      continue;
    }

    placedBoxes.push(padBox(spot.box, LABEL_GAP / 2));
    placed.push({
      id: req.id,
      text: chosenText,
      color: req.color,
      center: spot.center,
      box: spot.box,
      leaderTo: leaderPoint(req.geometry, spot.box, spot.anchor),
      hover: !!req.hover,
      selected: !!req.selected,
      alpha: req.hover || req.selected ? 1 : (req.alpha ?? 1),
      compact: chosenCompact,
    });
  }

  // Paint regular labels first, selected above them, hovered on very top
  placed.sort((a, b) => {
    const za = a.hover ? 2 : a.selected ? 1 : 0;
    const zb = b.hover ? 2 : b.selected ? 1 : 0;
    return za - zb;
  });

  return { placed, total: eligible.length, hidden };
}

/** Top-most placed label containing `screenPt`, or null. */
export function hitTestPlacedLabels(
  placed: readonly PlacedLabel[],
  screenPt: Pt,
): PlacedLabel | null {
  for (let i = placed.length - 1; i >= 0; i--) {
    if (ptInBox(screenPt, placed[i].box)) return placed[i];
  }
  return null;
}
