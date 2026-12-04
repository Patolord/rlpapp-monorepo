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
/** A line within this angle (as a sine) of the one walked runs along it, not across it. */
const PARALLEL_SIN = 0.1;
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
    if (!next) {
      return { points, stop: endsOnLine(idx, cur, heading, visited) ? "junction" : "end" };
    }
    for (const s of joined) visited.add(s.i);
    visited.add(next.i);
    const tee = teesOn(idx, next.a, next.b, next.i)[0];
    if (tee !== undefined) {
      points.push(along(next.a, next.b, tee));
      return { points, stop: "junction" };
    }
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
  // another line ending on the very segment picked bounds the run on that side
  const at = closestOnSegment(p, seg.a, seg.b).t;
  const tees = teesOn(idx, seg.a, seg.b, seg.i);
  const teeAhead = tees.find((t) => t > at);
  const teeBehind = tees.filter((t) => t < at).pop();
  const head = teeAhead === undefined ? seg.b : along(seg.a, seg.b, teeAhead);
  const tail = teeBehind === undefined ? seg.a : along(seg.a, seg.b, teeBehind);
  const forward: { points: Pt[]; stop: TraceStop } =
    teeAhead === undefined
      ? walk(idx, seg.a, seg.a, seg.b, maxGap, visited)
      : { points: [], stop: "junction" };
  if (forward.stop === "closed") {
    return {
      points: simplify([seg.a, seg.b, ...forward.points], SIMPLIFY),
      stops: ["closed", "closed"],
    };
  }
  const backward: { points: Pt[]; stop: TraceStop } =
    teeBehind === undefined
      ? walk(idx, seg.b, seg.b, seg.a, maxGap, visited)
      : { points: [], stop: "junction" };
  const all = [...backward.points.reverse(), tail, head, ...forward.points];
  return { points: simplify(all, SIMPLIFY), stops: [backward.stop, forward.stop] };
}

/** The point a fraction `t` of the way from `a` to `b`. */
const along = (a: Pt, b: Pt, t: number): Pt => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** Whether the segment from (x1, y1) to (x2, y2) runs along `u` (overlapping or continuing). */
function parallel(u: Pt, x1: number, y1: number, x2: number, y2: number): boolean {
  const len = Math.hypot(x2 - x1, y2 - y1);
  return len === 0 || Math.abs(u.x * (y2 - y1) - u.y * (x2 - x1)) / len < PARALLEL_SIN;
}

/**
 * Where, along the segment `self` from `a` to `b` (as fractions strictly inside it, sorted),
 * another line ends on it: a tee or a branch. The index keeps each path as drawn, never split
 * where another one meets it, so a walk from end to end would run past these.
 */
function teesOn(idx: VectorIndex, a: Pt, b: Pt, self: number): number[] {
  const len = dist(a, b);
  if (len <= 2 * JOIN) return [];
  const u = unit(a, b);
  const step = idx.cell / 2;
  const samples = Math.max(1, Math.ceil(len / step));
  const seen = new Set<number>([self]);
  const found: number[] = [];
  for (let k = 0; k <= samples; k++) {
    const s = along(a, b, k / samples);
    forEachSegmentNear(idx, s.x, s.y, step / 2 + JOIN, (x1, y1, x2, y2, i) => {
      if (seen.has(i)) return;
      seen.add(i);
      if (parallel(u, x1, y1, x2, y2)) return;
      for (const e of [
        { x: x1, y: y1 },
        { x: x2, y: y2 },
      ]) {
        const t = (e.x - a.x) * u.x + (e.y - a.y) * u.y;
        const off = Math.abs((e.x - a.x) * u.y - (e.y - a.y) * u.x);
        if (t > JOIN && t < len - JOIN && off <= JOIN) found.push(t / len);
      }
    });
  }
  return found.sort((p, q) => p - q);
}

/** Whether the walk, ending at `at`, ends on another line's side: the foot of a tee. */
function endsOnLine(idx: VectorIndex, at: Pt, heading: Pt, visited: Set<number>): boolean {
  let hit = false;
  forEachSegmentNear(idx, at.x, at.y, JOIN, (x1, y1, x2, y2, i) => {
    if (hit || visited.has(i) || parallel(heading, x1, y1, x2, y2)) return;
    const a = { x: x1, y: y1 };
    const b = { x: x2, y: y2 };
    const foot = closestOnSegment(at, a, b).pt;
    hit = dist(at, foot) <= JOIN && dist(foot, a) > JOIN && dist(foot, b) > JOIN;
  });
  return hit;
}
