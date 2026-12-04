import { describe, expect, it } from "vitest";
import { buildIndex } from "../pdf/vectorsCore";
import { centreDuct, keepJoined, snapShape, snapVertex } from "./drawnLines";
import { traceLine } from "./traceLine";

const index = (lines: [number, number, number, number][]) =>
  buildIndex(Float32Array.from(lines.flat()));

describe("snapVertex", () => {
  // an L-shaped line: (100,100) → (300,100) → (300,250)
  const idx = index([
    [100, 100, 300, 100],
    [300, 100, 300, 250],
  ]);

  it("moves a point beside a line onto it", () => {
    expect(snapVertex(idx, { x: 200, y: 104 })).toEqual({ x: 200, y: 100, kind: "on" });
  });

  it("prefers the line's end or bend when it is about as near", () => {
    expect(snapVertex(idx, { x: 296, y: 103 })).toEqual({ x: 300, y: 100, kind: "end" });
    expect(snapVertex(idx, { x: 97, y: 98 })).toEqual({ x: 100, y: 100, kind: "end" });
  });

  it("takes the line over an end that is much farther than it", () => {
    // 1 pt from the line, the bend 5.1 pt away: the line wins
    expect(snapVertex(idx, { x: 295, y: 101 })).toMatchObject({ x: 295, y: 100, kind: "on" });
  });

  it("leaves a point with no line near it", () => {
    expect(snapVertex(idx, { x: 200, y: 120 })).toBeNull();
  });
});

describe("snapShape", () => {
  const idx = index([[0, 0, 100, 0]]);

  it("snaps each vertex and says which ones it moved", () => {
    const out = snapShape(
      idx,
      [
        { x: 2, y: 3 },
        { x: 50, y: 40 },
        { x: 98, y: -2 },
      ],
      2,
    );
    expect(out.points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 40 },
      { x: 100, y: 0 },
    ]);
    expect(out.snapped).toEqual([true, false, true]);
  });

  it("keeps a shape as given when snapping would collapse it", () => {
    const given = [
      { x: 1, y: 1 },
      { x: 2, y: 1 },
    ];
    const out = snapShape(idx, given, 2);
    expect(out.points).toEqual(given);
    expect(out.snapped).toEqual([false, false]);
  });
});

describe("keepJoined", () => {
  it("puts an end on the end of an earlier run of the call or a run on the page", () => {
    const runs = keepJoined(
      [
        {
          given: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
          ],
          snapped: [
            { x: 0, y: 0 },
            { x: 98, y: 0 },
          ],
        },
        {
          given: [
            { x: 102, y: 1 },
            { x: 100, y: 80 },
          ],
          snapped: [
            { x: 103, y: 0 },
            { x: 100, y: 80 },
          ],
        },
      ],
      [{ x: 100, y: 83 }],
      6,
    );
    expect(runs[1]).toEqual([
      { x: 98, y: 0 },
      { x: 100, y: 83 },
    ]);
  });
});

describe("centreDuct", () => {
  // a duct 20 pt wide drawn as its two sides, along y = 100..120, then turning down at x 400..420
  const idx = index([
    [0, 100, 420, 100],
    [0, 120, 400, 120],
    [420, 100, 420, 300],
    [400, 120, 400, 300],
  ]);

  it("moves each leg onto the middle of its two sides", () => {
    const out = centreDuct(
      idx,
      [
        { x: 10, y: 104 },
        { x: 405, y: 104 },
        { x: 405, y: 290 },
      ],
      [20, 12],
    );
    expect(out.centred).toEqual([true, true]);
    expect(out.points[0]).toEqual({ x: 10, y: 110 });
    expect(out.points[1].x).toBeCloseTo(410);
    expect(out.points[1].y).toBeCloseTo(110);
    expect(out.points[2]).toEqual({ x: 410, y: 290 });
  });

  it("leaves a leg with no pair of sides the section's width apart", () => {
    const out = centreDuct(
      idx,
      [
        { x: 10, y: 104 },
        { x: 300, y: 104 },
      ],
      [50, 40],
    );
    expect(out.centred).toEqual([false]);
    expect(out.points[0]).toEqual({ x: 10, y: 104 });
  });
});

describe("traceLine", () => {
  it("follows a line both ways to its ends, merging straight stretches", () => {
    const idx = index([
      [0, 0, 50, 0],
      [50, 0, 100, 0],
      [100, 0, 100, 80],
    ]);
    const out = traceLine(idx, { x: 60, y: 2 }, 6, 0);
    expect(out?.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ]);
    expect(out?.stops).toEqual(["end", "end"]);
  });

  it("stops at a junction", () => {
    const idx = index([
      [0, 0, 100, 0],
      [100, 0, 200, 0],
      [100, 0, 100, 50],
    ]);
    const out = traceLine(idx, { x: 50, y: 1 }, 6, 0);
    expect(out?.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(out?.stops).toEqual(["end", "junction"]);
  });

  it("is not stopped by a piece drawn twice", () => {
    const idx = index([
      [0, 0, 100, 0],
      [100, 0, 0, 0],
      [100, 0, 150, 0],
    ]);
    expect(traceLine(idx, { x: 50, y: 1 }, 6, 0)?.points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 0 },
    ]);
  });

  it("crosses the gaps of a dashed line ahead of it, not a gap to the side", () => {
    const idx = index([
      [0, 0, 10, 0],
      [13, 0, 23, 0],
      [26, 0, 36, 0],
      [36, 3, 36, 20],
    ]);
    const dashed = traceLine(idx, { x: 5, y: 0 }, 6, 4);
    expect(dashed?.points).toEqual([
      { x: 0, y: 0 },
      { x: 36, y: 0 },
    ]);
    expect(traceLine(idx, { x: 5, y: 0 }, 6, 0)?.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
  });

  it("closes a loop and finds nothing far from any line", () => {
    const idx = index([
      [0, 0, 50, 0],
      [50, 0, 50, 50],
      [50, 50, 0, 50],
      [0, 50, 0, 0],
    ]);
    expect(traceLine(idx, { x: 20, y: 1 }, 6, 0)?.stops).toEqual(["closed", "closed"]);
    expect(traceLine(idx, { x: 25, y: 25 }, 6, 0)).toBeNull();
  });
});
