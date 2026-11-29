/**
 * Canvas painting of the viewer overlay: measurements, locations and labels in screen space.
 * Pure drawing; the Viewer decides what is visible, selected or hovered.
 */
import { type Box, bbox, type Pt, polygonArea, polylineLength, segmentMidpoint } from "./geom";
import {
  closestPointOnBox,
  compactLabelText,
  compactZoneText,
  LABEL_METRICS,
  type LabelGeometry,
  type LabelMetrics,
  type LabelRequest,
  type PlacedLabel,
} from "./labelLayout";
import { type LabelShape, type ShapeOpts, shapesOf } from "./markingShapes";
import { drawSymbol } from "./symbols";
import type { Location } from "./types";
import { formatArea, type Kind, type PageScale } from "./units";

/** Screen transform: CSS pixels per page point and the page origin on screen. */
export type View = { zoom: number; x: number; y: number };

const toScreen = (p: Pt, v: View): Pt => ({ x: p.x * v.zoom + v.x, y: p.y * v.zoom + v.y });

/** Geometry and label come from lib/markingShapes (`ShapeOpts`); the rest is screen state. */
export interface DrawOpts extends ShapeOpts {
  selected: boolean;
  hover: boolean;
  dashed: boolean;
  /** Multiplier for the hatch fill of areas and locations (0 = outline only, default 1). */
  fillAlpha?: number;
  /** Draw geometry only; the caller paints labels in a separate collision-aware pass. */
  skipLabel?: boolean;
}

const MARK_PX = 18;

export function drawMeasurement(
  ctx: CanvasRenderingContext2D,
  v: View,
  pts: readonly Pt[],
  kind: Kind,
  color: string,
  scale: PageScale | null,
  o: DrawOpts,
) {
  const shape = shapesOf(pts, kind, scale, o);
  const sp = pts.map((p) => toScreen(p, v));
  ctx.save();
  if (shape.type === "symbol") {
    const c = sp[0];
    const emphasis = o.selected || o.hover;
    drawSymbol(ctx, shape.symbol.id, c.x, c.y, emphasis ? MARK_PX + 4 : MARK_PX, color, emphasis);
    if (o.selected) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, 12, 0, Math.PI * 2);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "#101a30";
      ctx.stroke();
    }
    if (!o.skipLabel && shape.label) drawShapeLabel(ctx, v, shape.label, color);
    ctx.restore();
    return;
  }
  if (shape.type === "ring") {
    // fixed length placed by a click kit: a ring around the point, its length on hover
    const c = sp[0];
    ctx.beginPath();
    ctx.arc(c.x, c.y, o.selected || o.hover ? 13 : 11, 0, Math.PI * 2);
    if (o.dashed) ctx.setLineDash([4, 3]);
    ctx.lineWidth = o.selected || o.hover ? 3 : 2;
    ctx.strokeStyle = o.selected ? "#101a30" : color;
    ctx.stroke();
    if (!o.skipLabel && (o.hover || o.selected) && shape.label) {
      drawShapeLabel(ctx, v, shape.label, color);
    }
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(sp[0].x, sp[0].y);
  for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i].x, sp[i].y);
  if (shape.closed) {
    ctx.closePath();
    const k = o.fillAlpha ?? 1;
    if (k > 0) {
      ctx.fillStyle = hexAlpha(color, (o.selected || o.hover ? 0.38 : 0.24) * k);
      ctx.fill();
    }
  }
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (o.dashed) ctx.setLineDash([6, 4]);
  ctx.lineWidth = o.selected || o.hover ? 4 : 3;
  ctx.strokeStyle = o.selected ? "#101a30" : color;
  ctx.stroke();
  if (o.selected) {
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // vertices
  const vr = o.selected ? 4 : 2.5;
  for (const p of sp) {
    ctx.beginPath();
    ctx.rect(p.x - vr, p.y - vr, vr * 2, vr * 2);
    ctx.fillStyle = o.selected ? "#fff" : color;
    ctx.fill();
    if (o.selected) {
      ctx.strokeStyle = "rgba(0,0,0,0.8)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  if (!o.skipLabel && shape.label) drawShapeLabel(ctx, v, shape.label, color);
  ctx.restore();
}

/** A marking's label at its page-space anchor, shifted by its offset in screen pixels. */
function drawShapeLabel(ctx: CanvasRenderingContext2D, v: View, l: LabelShape, accent: string) {
  const at = toScreen(l.at, v);
  drawLabel(ctx, l.text, at.x + (l.offset?.x ?? 0), at.y + (l.offset?.y ?? 0), accent, l.beside);
}

/** Zones: dashed outline, faint fill, name + area label near the top of the polygon. */
export function drawZone(
  ctx: CanvasRenderingContext2D,
  v: View,
  pts: readonly Pt[],
  loc: Location | null,
  scale: PageScale | null,
  o: DrawOpts,
) {
  if (pts.length < 2) return;
  const color = loc?.color ?? "#2b3990";
  const sp = pts.map((p) => toScreen(p, v));
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(sp[0].x, sp[0].y);
  for (let i = 1; i < sp.length; i++) ctx.lineTo(sp[i].x, sp[i].y);
  ctx.closePath();
  const k = o.fillAlpha ?? 1;
  if (k > 0) {
    ctx.fillStyle = hexAlpha(color, (o.selected || o.hover ? 0.14 : 0.07) * k);
    ctx.fill();
  }
  ctx.setLineDash(o.dashed ? [4, 4] : [10, 6]);
  ctx.lineWidth = o.selected || o.hover ? 3 : 2;
  ctx.strokeStyle = o.selected ? "#101a30" : color;
  ctx.stroke();
  ctx.setLineDash([]);
  if (o.selected) {
    for (const p of sp) {
      ctx.beginPath();
      ctx.rect(p.x - 4, p.y - 4, 8, 8);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.8)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
  if (!o.skipLabel && pts.length >= 3) {
    const area = polygonArea(pts);
    const areaText = scale
      ? formatArea(area / (scale.pointsPerUnit * scale.pointsPerUnit), scale.unit)
      : `${area.toFixed(0)} pt²`;
    const b = bbox(pts);
    const top = toScreen({ x: (b.minX + b.maxX) / 2, y: b.minY }, v);
    drawLabel(ctx, loc ? `${loc.name} · ${areaText}` : areaText, top.x, top.y + 12, color);
  }
  ctx.restore();
}

/**
 * The mark of a suggestion an AI agent made and the user has not reviewed yet: a small "IA" tag
 * beside the marking's anchor (its geometry is also drawn dashed).
 */
export function drawAiBadge(ctx: CanvasRenderingContext2D, v: View, at: Pt) {
  const c = toScreen(at, v);
  const x = Math.round(c.x) - 26;
  const y = Math.round(c.y) - 24;
  ctx.save();
  ctx.fillStyle = "#7c3aed";
  ctx.beginPath();
  ctx.roundRect(x, y, 20, 14, 4);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText("IA", x + 10, y + 7.5);
  ctx.restore();
}

/** A vertex handle (index) or a segment midpoint handle (segment index) under the pointer. */
export interface HandleRef {
  index: number;
  mid: boolean;
}

/**
 * Edit handles of the one selected marking: a square on each vertex and, with `midpoints`, a
 * small diamond on each segment (the closing one too when `closed`) to drag a new vertex from.
 */
export function drawHandles(
  ctx: CanvasRenderingContext2D,
  pts: readonly Pt[],
  v: View,
  o: {
    midpoints: boolean;
    closed?: boolean;
    hot?: HandleRef | null;
    /** the hot vertex is being dragged: draw it as a small dot so the snap marker stays readable */
    dragging?: boolean;
  },
) {
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "#101a30";
  if (o.midpoints && pts.length >= 2) {
    const n = o.closed && pts.length > 2 ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const c = toScreen(segmentMidpoint(pts, i), v);
      const r = o.hot?.mid && o.hot.index === i ? 5.5 : 4;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y - r);
      ctx.lineTo(c.x + r, c.y);
      ctx.lineTo(c.x, c.y + r);
      ctx.lineTo(c.x - r, c.y);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fill();
      ctx.stroke();
    }
  }
  pts.forEach((p, i) => {
    const c = toScreen(p, v);
    const hot = o.hot && !o.hot.mid && o.hot.index === i;
    if (hot && o.dragging) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.stroke();
      return;
    }
    const r = hot ? 6.5 : 5;
    ctx.beginPath();
    ctx.rect(Math.round(c.x) - r + 0.5, Math.round(c.y) - r + 0.5, r * 2 - 1, r * 2 - 1);
    ctx.fillStyle = hot ? "#facc15" : "#fff";
    ctx.fill();
    ctx.stroke();
  });
  ctx.restore();
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  accent: string,
  /** `x` is the label's left edge instead of its centre. */
  fromLeft = false,
) {
  ctx.save();
  ctx.font = labelFont(LABEL_METRICS.md);
  const w = measureLabelText(ctx, LABEL_METRICS.md, text) + LABEL_METRICS.md.padX * 2;
  if (fromLeft) x += w / 2;
  const h = LABEL_METRICS.md.h;
  const rx = Math.round(x - w / 2);
  const ry = Math.round(y - h / 2);
  ctx.fillStyle = "rgba(15,15,15,0.85)";
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, LABEL_METRICS.md.radius);
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

const FONT_FAMILY = "Cascadia Mono, Consolas, ui-monospace, monospace";
const textWidthCache = new Map<string, number>();

export const labelFont = (metrics: LabelMetrics): string => `${metrics.fontPx}px ${FONT_FAMILY}`;

/** Cached text width in CSS px so 60fps pan/zoom avoids repeated `ctx.measureText` calls. */
export function measureLabelText(
  ctx: CanvasRenderingContext2D,
  metrics: LabelMetrics,
  text: string,
): number {
  const key = `${metrics.fontPx}|${text}`;
  const cached = textWidthCache.get(key);
  if (cached !== undefined) return cached;
  ctx.font = labelFont(metrics);
  const w = ctx.measureText(text).width;
  if (textWidthCache.size > 2000) textWidthCache.clear();
  textWidthCache.set(key, w);
  return w;
}

/** Screen-space obstacle box of a count symbol, so labels prefer not to cover it. */
export function symbolObstacleBox(at: Pt, v: View): Box {
  const c = toScreen(at, v);
  const half = MARK_PX / 2 + 2;
  return { minX: c.x - half, minY: c.y - half, maxX: c.x + half, maxY: c.y + half };
}

/** Screen-space obstacle box of an "IA" suggestion badge. */
export function aiBadgeObstacleBox(at: Pt, v: View): Box {
  const c = toScreen(at, v);
  const x = Math.round(c.x) - 26;
  const y = Math.round(c.y) - 24;
  return { minX: x - 1, minY: y - 1, maxX: x + 21, maxY: y + 15 };
}

/** Builds a screen-space `LabelRequest` for a measurement, or null when it has no label. */
export function measurementLabelRequest(
  id: string,
  v: View,
  pts: readonly Pt[],
  kind: Kind,
  color: string,
  scale: PageScale | null,
  o: DrawOpts & {
    active?: boolean;
    alpha?: number;
    dimmed?: boolean;
    stickyCenter?: Pt;
  },
): LabelRequest | null {
  const shape = shapesOf(pts, kind, scale, o);
  if (!shape.label) return null;
  if (shape.type === "ring" && !o.hover && !o.selected) return null;

  let geometry: LabelGeometry;
  let order: number;
  if (shape.type === "symbol") {
    geometry = {
      kind: "symbol",
      at: toScreen(shape.label.at, v),
      offset: shape.label.offset ?? { x: 0, y: 0 },
      beside: !!shape.label.beside,
    };
    order = 0;
  } else if (shape.type === "ring") {
    geometry = {
      kind: "ring",
      at: toScreen(shape.label.at, v),
      offset: shape.label.offset ?? { x: 0, y: 0 },
    };
    order = 0;
  } else if (shape.closed) {
    geometry = {
      kind: "polygon",
      points: pts.map((p) => toScreen(p, v)),
      anchor: toScreen(shape.label.at, v),
    };
    order = Math.sqrt(polygonArea(pts));
  } else {
    geometry = {
      kind: "polyline",
      points: pts.map((p) => toScreen(p, v)),
    };
    order = polylineLength(pts);
  }

  const priority = o.hover ? 0 : o.selected ? 1 : o.active ? 2 : 3;
  return {
    id,
    text: shape.label.text,
    compactText: compactLabelText(shape.label.text, { tag: o.tag, label: o.label, kind }),
    color,
    geometry,
    priority,
    order,
    pinned: o.hover || o.selected,
    hover: o.hover,
    selected: o.selected,
    alpha: o.alpha,
    dimmed: o.dimmed,
    stickyCenter: o.stickyCenter,
  };
}

/** Builds a screen-space `LabelRequest` for a location zone, or null when it has fewer than 3 points. */
export function zoneLabelRequest(
  id: string,
  v: View,
  pts: readonly Pt[],
  loc: Location | null,
  scale: PageScale | null,
  o: {
    selected: boolean;
    hover: boolean;
    alpha?: number;
    stickyCenter?: Pt;
  },
): LabelRequest | null {
  if (pts.length < 3) return null;
  const area = polygonArea(pts);
  const areaText = scale
    ? formatArea(area / (scale.pointsPerUnit * scale.pointsPerUnit), scale.unit)
    : `${area.toFixed(0)} pt²`;
  const text = loc ? `${loc.name} · ${areaText}` : areaText;
  const color = loc?.color ?? "#2b3990";
  const sp = pts.map((p) => toScreen(p, v));
  return {
    id,
    text,
    compactText: compactZoneText(loc?.name ?? null, text),
    color,
    geometry: { kind: "zone", points: sp, box: bbox(sp) },
    priority: o.hover ? 0 : o.selected ? 1 : 4,
    order: Math.sqrt(area),
    pinned: o.hover || o.selected,
    hover: o.hover,
    selected: o.selected,
    alpha: o.alpha,
    stickyCenter: o.stickyCenter,
  };
}

/**
 * Paints all placed labels from `layoutLabels`: subtle leader lines for displaced labels first,
 * then label pills back-to-front with selected/hovered emphasis.
 */
export function drawPlacedLabels(
  ctx: CanvasRenderingContext2D,
  placed: readonly PlacedLabel[],
  style: { metrics: LabelMetrics; opacity: number },
) {
  if (placed.length === 0) return;
  const { metrics, opacity } = style;
  ctx.save();

  // Pass 1: leader lines under all pills so they never cross over pill text
  for (const p of placed) {
    if (!p.leaderTo) continue;
    const edge = closestPointOnBox(p.box, p.leaderTo);
    const alpha = p.hover || p.selected ? 0.9 : opacity * p.alpha * 0.75;
    ctx.globalAlpha = alpha;
    // subtle light halo so the thin leader reads on dense hatches and dark PDF lines
    ctx.beginPath();
    ctx.moveTo(edge.x, edge.y);
    ctx.lineTo(p.leaderTo.x, p.leaderTo.y);
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.leaderTo.x, p.leaderTo.y, 2.3, 0, Math.PI * 2);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 0.9;
    ctx.stroke();
  }

  // Pass 2: label pills
  ctx.font = labelFont(metrics);
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  for (const p of placed) {
    const w = p.box.maxX - p.box.minX;
    const h = p.box.maxY - p.box.minY;
    const rx = Math.round(p.box.minX);
    const ry = Math.round(p.box.minY);
    ctx.globalAlpha = p.hover || p.selected ? 1 : opacity * p.alpha;
    ctx.save();
    if (p.hover) {
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6;
      ctx.shadowOffsetY = 1;
    }
    ctx.fillStyle = p.hover
      ? "rgba(15,18,28,0.96)"
      : p.selected
        ? "rgba(15,18,28,0.94)"
        : "rgba(15,15,15,0.84)";
    ctx.beginPath();
    ctx.roundRect(rx, ry, w, h, metrics.radius);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.hover || p.selected ? 1.5 : 1;
    ctx.beginPath();
    ctx.roundRect(rx, ry, w, h, metrics.radius);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.fillText(p.text, p.center.x, p.center.y + 0.5);
  }

  ctx.restore();
}

function hexAlpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
