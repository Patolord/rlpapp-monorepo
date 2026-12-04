/**
 * Puts the runs the agent traces on the lines of the drawing. The agent places every vertex by
 * eye on a picture, and its coordinates drift by a few points; the PDF's own vector paths (the
 * index the canvas snaps to, pdf/vectorsCore.ts) say where the line really is. Pure functions
 * over that index, so the run tools stay thin and the tests need no PDF.
 */
import { closestOnSegment, dist, type Pt, polylineLength } from "../geom";
import { forEachSegmentNear, type VectorIndex } from "../pdf/vectorsCore";
import { optBool } from "./args";
import type { DrawingDoc } from "./context";
import type { JsonSchema } from "./toolTypes";

/** How far, in page points, a vertex may move to land on a drawn line. */
export const SNAP_RADIUS = 6;
/**
 * A line's end (or a bend) wins over the nearest point along a line when it is at most this much
 * farther: the end of a run is where the drawn line ends, not the foot of a perpendicular.
 */
const END_PREFERENCE = 3;

export type VertexSnapKind = "end" | "on";

export interface SnappedVertex extends Pt {
  kind: VertexSnapKind;
}

/**
 * The nearest place on a drawn line within `r` of `p`: the end of a segment (a line's end or a
 * bend) when it is about as near as the line itself, else the nearest point along a line. Null
 * when no line passes within `r`.
 */
export function snapVertex(idx: VectorIndex, p: Pt, r = SNAP_RADIUS): SnappedVertex | null {
  let end: Pt | null = null;
  let endD = r;
  let on: Pt | null = null;
  let onD = r;
  forEachSegmentNear(idx, p.x, p.y, r, (x1, y1, x2, y2) => {
    const a = { x: x1, y: y1 };
    const b = { x: x2, y: y2 };
    for (const e of [a, b]) {
      const d = dist(p, e);
      if (d < endD) {
        endD = d;
        end = e;
      }
    }
    const foot = closestOnSegment(p, a, b).pt;
    const d = dist(p, foot);
    if (d < onD) {
      onD = d;
      on = foot;
    }
  });
  const nearestEnd = end as Pt | null;
  const nearestOn = on as Pt | null;
  if (nearestEnd && (!nearestOn || endD <= onD + END_PREFERENCE)) {
    return { ...nearestEnd, kind: "end" };
  }
  return nearestOn ? { ...nearestOn, kind: "on" } : null;
}

/** Drop a vertex equal to the one before it (two vertices snapped to the same end). */
function dedupe(pts: readonly Pt[]): Pt[] {
  return pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > 0.01);
}

/**
 * Snap every vertex of a polyline or polygon. A shape that would collapse below `min` vertices
 * (two vertices snapped onto one end) is kept as given, every vertex counted as not snapped.
 */
export function snapShape(
  idx: VectorIndex,
  pts: readonly Pt[],
  min: number,
  r = SNAP_RADIUS,
): { points: Pt[]; snapped: boolean[] } {
  const hits = pts.map((p) => snapVertex(idx, p, r));
  const moved = pts.map((p, i) => {
    const hit = hits[i];
    return hit ? { x: hit.x, y: hit.y } : p;
  });
  const points = dedupe(moved);
  if (points.length < min) return { points: [...pts], snapped: pts.map(() => false) };
  return { points, snapped: hits.map((h) => h !== null) };
}

/**
 * Snap every shape of a call, each vertex counted in the tally under the name `label` gives it
 * (its place in the arguments). Shapes come back as given when snapping is off.
 */
export function snapShapes(
  src: { idx: VectorIndex | null; tally: SnapTally },
  shapes: readonly Pt[][],
  min: number,
  label: (shape: number, vertex: number) => string,
): Pt[][] {
  const { idx, tally } = src;
  if (!idx) return [...shapes];
  return shapes.map((shape, i) => {
    const out = snapShape(idx, shape, min);
    out.snapped.forEach((ok, j) => {
      tally.add(label(i, j), ok);
    });
    return out.points;
  });
}

export interface JoinedRun {
  points: Pt[];
  /** Whether a join moved the run's first / last vertex off where the snapping put it. */
  movedStart: boolean;
  movedEnd: boolean;
}

/**
 * Keep the runs of a call joined where the model joined them, after their vertices were snapped
 * on their own. Runs connect through their ends (within `tol`, the VRF tree's rule): an end the
 * model put on an end of an earlier run of the call, or of a run already on the page (`fixed`),
 * goes exactly where that end went. A join the model made (by its own coordinates) wins over
 * one the snapping alone made, a run's end never joins its own start, and a join that would
 * fold a run onto one point is not made.
 */
export function keepJoined(
  runs: readonly { given: readonly Pt[]; snapped: readonly Pt[] }[],
  fixed: readonly Pt[],
  tol: number,
): JoinedRun[] {
  const ends = fixed.map((p) => ({ given: p, at: p, run: -1 }));
  const nearest = (run: number, gap: (e: (typeof ends)[number]) => number): Pt | null => {
    let best: { at: Pt; d: number } | null = null;
    for (const e of ends) {
      if (e.run === run) continue;
      const d = gap(e);
      if (d <= tol && (!best || d < best.d)) best = { at: e.at, d };
    }
    return best ? best.at : null;
  };
  const join = (run: number, given: Pt, at: Pt): Pt =>
    nearest(run, (e) => dist(given, e.given)) ?? nearest(run, (e) => dist(at, e.at)) ?? at;
  return runs.map(({ given, snapped }, run) => {
    const out = [...snapped];
    const last = out.length - 1;
    const start = join(run, given[0], out[0]);
    const end = join(run, given[given.length - 1], out[last]);
    const folds = polylineLength([start, ...out.slice(1, last), end]) < 0.01;
    if (!folds) {
      out[0] = start;
      out[last] = end;
    }
    ends.push(
      { given: given[0], at: out[0], run },
      { given: given[given.length - 1], at: out[last], run },
    );
    return {
      points: out,
      movedStart: dist(out[0], snapped[0]) > 0.01,
      movedEnd: dist(out[last], snapped[last]) > 0.01,
    };
  });
}

/** Lines within this angle (as a sine) of a duct leg count as its sides. */
const PARALLEL_SIN = 0.1;
/** A pair of sides is the duct when its gap is the section's width within this fraction. */
const WIDTH_TOLERANCE = 0.25;

/**
 * The sideways move (along the leg's normal) that puts the leg from `a` to `b` midway between
 * the two drawn lines on either side of it that are one of `widths` apart, or null when no such
 * pair runs beside it. Tried at the middle of the leg, then at its quarters (a side may break
 * for a fitting or a label).
 */
function legShift(idx: VectorIndex, a: Pt, b: Pt, widths: readonly number[]): number | null {
  const len = dist(a, b);
  if (len < 1) return null;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const reach = Math.max(...widths) * 1.5;
  for (const t of [0.5, 0.25, 0.75]) {
    const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const offsets: number[] = [];
    forEachSegmentNear(idx, m.x, m.y, reach, (x1, y1, x2, y2) => {
      const sl = Math.hypot(x2 - x1, y2 - y1);
      if (sl === 0) return;
      const cross = (u.x * (y2 - y1) - u.y * (x2 - x1)) / sl;
      if (Math.abs(cross) > PARALLEL_SIN) return;
      const foot = closestOnSegment(m, { x: x1, y: y1 }, { x: x2, y: y2 });
      if (foot.t <= 0 || foot.t >= 1) return;
      offsets.push((foot.pt.x - m.x) * n.x + (foot.pt.y - m.y) * n.y);
    });
    let best: { mid: number; misfit: number } | null = null;
    for (const width of widths) {
      for (const lo of offsets) {
        for (const hi of offsets) {
          const gap = hi - lo;
          if (gap <= 0 || Math.abs(gap - width) > width * WIDTH_TOLERANCE) continue;
          // the agent's leg must lie between the two sides: beyond them is another duct
          if (lo > 0 || hi < 0) continue;
          const mid = (lo + hi) / 2;
          const misfit = (Math.abs(mid) + Math.abs(gap - width)) / width;
          if (!best || misfit < best.misfit) best = { mid, misfit };
        }
      }
    }
    if (best) return best.mid;
  }
  return null;
}

/** Where the lines through `p` along `u` and through `q` along `v` cross; null when parallel. */
function intersect(p: Pt, u: Pt, q: Pt, v: Pt): Pt | null {
  const den = u.x * v.y - u.y * v.x;
  if (Math.abs(den) < 0.1) return null;
  const t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / den;
  return { x: p.x + u.x * t, y: p.y + u.y * t };
}

/**
 * Centre a duct's polyline between its two drawn sides. A rectangular duct is drawn as two
 * parallel lines one side of its section apart (at the page's scale; `widths` are both sides, as
 * which one the plan shows is not known), and its centreline is seldom drawn, so snapping its
 * vertices to the nearest line would put the run on one side. Each leg moves sideways onto the
 * middle of its sides; bends land where the moved legs cross, the ends move with their leg.
 * Where a leg finds no pair of sides it stays where it was.
 */
export function centreDuct(
  idx: VectorIndex,
  pts: readonly Pt[],
  widths: readonly number[],
): { points: Pt[]; centred: boolean[] } {
  const legs = pts.slice(1).map((b, i) => {
    const a = pts[i];
    const len = dist(a, b);
    const u = len > 0 ? { x: (b.x - a.x) / len, y: (b.y - a.y) / len } : { x: 1, y: 0 };
    const shift = legShift(idx, a, b, widths);
    return { u, shift, n: { x: -u.y * (shift ?? 0), y: u.x * (shift ?? 0) } };
  });
  // Two legs in line share their vertex, so they can only move together. When they would move
  // differently (one found its sides and the other did not, or a reduction off the axis), both
  // stay as given rather than bend at that vertex; that can reach the next leg in line too.
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 1; i < legs.length; i++) {
      const [a, b] = [legs[i - 1], legs[i]];
      if (Math.abs(a.u.x * b.u.y - a.u.y * b.u.x) >= PARALLEL_SIN) continue;
      if (dist(a.n, b.n) <= 0.5) continue;
      for (const leg of [a, b]) {
        leg.shift = null;
        leg.n = { x: 0, y: 0 };
      }
      changed = true;
    }
  }
  const moved = (p: Pt, n: Pt): Pt => ({ x: p.x + n.x, y: p.y + n.y });
  const points = pts.map((p, i) => {
    const before = legs[i - 1];
    const after = legs[i];
    if (!before) return moved(p, after.n);
    if (!after) return moved(p, before.n);
    return (
      intersect(moved(p, before.n), before.u, moved(p, after.n), after.u) ??
      moved(p, { x: (before.n.x + after.n.x) / 2, y: (before.n.y + after.n.y) / 2 })
    );
  });
  return { points, centred: legs.map((l) => l.shift !== null) };
}

/** At most this many vertices are named in a tool's result; the rest are counted. */
const LISTED = 12;

/**
 * What the run tools tell the model about the snapping: how many vertices landed on a drawn
 * line and which ones stayed where the model put them, so it rechecks only those.
 */
export class SnapTally {
  private on = 0;
  private kept: string[] = [];
  private joined: string[] = [];

  constructor(private readonly off: string | null) {}

  /** A vertex (or a duct leg) by its place in the arguments, e.g. `paths[0][2]`. */
  add(label: string, snapped: boolean): void {
    if (snapped) this.on++;
    else this.kept.push(label);
  }

  /** A run's end that went onto another run's end (keepJoined), wherever that end is. */
  addJoined(label: string): void {
    this.joined.push(label);
  }

  /**
   * The snap field of a tool's result: how many `what` ("vertices", "legs") landed on the
   * drawing, the ones kept as given with `note` saying why, and the ends joined to other runs.
   */
  report(what: string, note = KEPT_VERTICES): Record<string, unknown> | string {
    if (this.off) return this.off;
    return {
      [`${what}_on_drawn_line`]: this.on,
      [`${what}_kept_as_given`]: this.kept.length,
      ...(this.kept.length > 0 ? { kept: listed(this.kept), note } : {}),
      ...(this.joined.length > 0
        ? { ends_joined_to_other_runs: listed(this.joined), joined_note: JOINED_ENDS }
        : {}),
    };
  }
}

/** The first labels of a list, and how many more there are. */
function listed(labels: readonly string[]): string[] {
  const first = labels.slice(0, LISTED);
  const more = labels.length - first.length;
  return more > 0 ? [...first, `+${more} more`] : first;
}

const JOINED_ENDS =
  "These ends went onto the end of another run you joined them to, not onto the drawn line.";

const KEPT_VERTICES =
  "No drawn line was near these: they stay where you put them. Check them on view_page; if the line is there, trace_line gives its exact path.";

const SNAP_OFF_BY_ARGUMENT = "off: you passed snap: false, every vertex is where you put it";
const SNAP_OFF_NO_LINES =
  "off: this page has no vector lines (a scan, or lines the PDF does not carry), every vertex is where you put it";

/** The `snap` argument of the run tools. */
export const SNAP_SCHEMA: JsonSchema = {
  type: "boolean",
  description: `Move each vertex onto the drawn line within ${SNAP_RADIUS} page points of it (default true). Pass false only for a run the sheet does not draw as a line.`,
};

/**
 * The page's lines a run tool snaps to, unless the call turned snapping off or the page has
 * none; the tally starts with the reason it is off.
 */
export async function snapSource(
  args: Record<string, unknown>,
  doc: DrawingDoc,
  page: number,
): Promise<{ idx: VectorIndex | null; tally: SnapTally }> {
  if (optBool(args, "snap") === false) {
    return { idx: null, tally: new SnapTally(SNAP_OFF_BY_ARGUMENT) };
  }
  const idx = await doc.lines(page);
  return idx && idx.count > 0
    ? { idx, tally: new SnapTally(null) }
    : { idx: null, tally: new SnapTally(SNAP_OFF_NO_LINES) };
}
