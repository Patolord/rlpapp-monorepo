/**
 * Follows a drawn line through the PDF's vector paths (pdf/vectorsCore.ts), from a point on it
 * to where it ends or meets another line, both ways. The agent picks a point on a run; the app
 * gives back the run's exact polyline, instead of the model placing every bend by eye.
 */
import { closestOnSegment, dist, type Pt, simplify } from "../geom";
import { forEachSegmentNear, type VectorIndex } from "../pdf/vectorsCore";

/** Segment ends closer than this (page points) are joined. */
const JOIN = 0.5;
/** A dash continues the line when it starts ahead within this angle (as a cosine, ~15°). */
const AHEAD_COS = Math.cos((15 * Math.PI) / 180);
/** Segments walked in one direction before giving up (a hatch or a text outline). */
const MAX_STEPS = 20_000;
/** Bends closer to a straight line than this (page points) are dropped from the result. */
const SIMPLIFY = 0.3;

/**
 * Why the walk stopped at an end: the line ends, two or more lines continue from there
 * (a tee, a crossing drawn as joined segments), it came back to where it started, or it ran
 * too long to be one run.
 */
export type TraceStop = "end" | "junction" | "closed" | "limit";

export interface TracedLine {
  points: Pt[];
  /** The two ends, in the order of `points`. */
  stops: [TraceStop, TraceStop];
}

interface Seg {
  i: number;
  a: Pt;
  b: Pt;
}

const unit = (from: Pt, to: Pt): Pt => {
  const d = dist(from, to);
  return d === 0 ? { x: 0, y: 0 } : { x: (to.x - from.x) / d, y: (to.y - from.y) / d };
};
const dot = (u: Pt, v: Pt) => u.x * v.x + u.y * v.y;

/** The segment nearest to `p` within `r`, or null. */
function nearestSegment(idx: VectorIndex, p: Pt, r: number): Seg | null {
  let best: Seg | null = null;
  let bestD = r;
  forEachSegmentNear(idx, p.x, p.y, r, (x1, y1, x2, y2, i) => {
    const a = { x: x1, y: y1 };
    const b = { x: x2, y: y2 };
    const d = dist(p, closestOnSegment(p, a, b).pt);
    if (d < bestD) {
      bestD = d;
      best = { i, a, b };
    }
  });
  return best;
}

/**
 * Walk on from `at`, heading away from `from`, through segments that start there (or, across a gap
 * of at most `maxGap`, just ahead of it: a dashed line). Returns the points passed, `at` not
 * included, and why it stopped.
 */
function walk(
  idx: VectorIndex,
  start: Pt,
  from: Pt,
  at: Pt,
  maxGap: number,
  visited: Set<number>,
): { points: Pt[]; stop: TraceStop } {
  const points: Pt[] = [];
  let prev = from;
  let cur = at;
  let heading = unit(from, at);
  for (let step = 0; step < MAX_STEPS; step++) {
    const joined: Seg[] = [];
    let dash: { seg: Seg; gap: number } | null = null;
    forEachSegmentNear(idx, cur.x, cur.y, Math.max(maxGap, JOIN) + JOIN, (x1, y1, x2, y2, i) => {
      if (visited.has(i)) return;
      const p = { x: x1, y: y1 };
      const q = { x: x2, y: y2 };
      // orient the segment away from where the walk stands
      const [near, far] = dist(cur, p) <= dist(cur, q) ? [p, q] : [q, p];
      const gap = dist(cur, near);
      if (gap <= JOIN) {
        // the piece just walked, drawn a second time: not a way on
        if (dist(far, prev) <= JOIN) {
          visited.add(i);
          return;
        }
        joined.push({ i, a: near, b: far });
        return;
      }
      if (gap > maxGap) return;
      if (dot(unit(cur, near), heading) < AHEAD_COS) return;
      if (dot(unit(near, far), heading) < AHEAD_COS) return;
      if (!dash || gap < dash.gap) dash = { seg: { i, a: near, b: far }, gap };
    });
    // the same piece drawn twice (a stroke over a fill) is one way on, not a junction
    const ways = joined.filter((s, k) => !joined.slice(0, k).some((o) => dist(o.b, s.b) <= JOIN));
    let next: Seg | null = null;
    if (ways.length > 1) return { points, stop: "junction" };
    if (ways.length === 1) next = ways[0];
    else if (dash) {
      next = (dash as { seg: Seg }).seg;
      points.push(next.a);
    }
    if (!next) return { points, stop: "end" };
    for (const s of joined) visited.add(s.i);
    visited.add(next.i);
    heading = unit(next.a, next.b);
    prev = next.a;
    cur = next.b;
    points.push(cur);
    if (dist(cur, start) <= JOIN) return { points, stop: "closed" };
  }
  return { points, stop: "limit" };
}

/**
 * The drawn line through the point nearest to `p` (within `r`), followed both ways to its ends
 * or junctions, as a polyline with its straight stretches merged. Null when no line passes
 * within `r`. `maxGap` bridges the gaps of a dashed line (0 to follow solid lines only).
 */
export function traceLine(idx: VectorIndex, p: Pt, r: number, maxGap: number): TracedLine | null {
  const seg = nearestSegment(idx, p, r);
  if (!seg) return null;
  const visited = new Set<number>([seg.i]);
  const forward = walk(idx, seg.a, seg.a, seg.b, maxGap, visited);
  if (forward.stop === "closed") {
    return {
      points: simplify([seg.a, seg.b, ...forward.points], SIMPLIFY),
      stops: ["closed", "closed"],
    };
  }
  const backward = walk(idx, seg.b, seg.b, seg.a, maxGap, visited);
  const all = [...backward.points.reverse(), seg.a, seg.b, ...forward.points];
  return { points: simplify(all, SIMPLIFY), stops: [backward.stop, forward.stop] };
}
