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
    expect(runs[1].points).toEqual([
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

describe("keepJoined, what it refuses", () => {
  const run = (given: [number, number][], snapped: [number, number][] = given) => ({
    given: given.map(([x, y]) => ({ x, y })),
    snapped: snapped.map(([x, y]) => ({ x, y })),
  });

  it("never joins a short run's end to its own start", () => {
    const [out] = keepJoined(
      [
        run([
          [100, 100],
          [104, 100],
        ]),
      ],
      [],
      6,
    );
    expect(out.points).toEqual([
      { x: 100, y: 100 },
      { x: 104, y: 100 },
    ]);
    expect(out).toMatchObject({ movedStart: false, movedEnd: false });
  });

  it("keeps the join the model made over one the snapping alone made", () => {
    // the model put the second run's start on the first run's end (4 pt off); the snapping
    // moved it 2 pt from another run's end, which the model did not join it to
    const [, second] = keepJoined(
      [
        run([
          [0, 100],
          [100, 100],
        ]),
        run(
          [
            [104, 100],
            [104, 200],
          ],
          [
            [112, 100],
            [104, 200],
          ],
        ),
      ],
      [{ x: 114, y: 100 }],
      6,
    );
    expect(second.points[0]).toEqual({ x: 100, y: 100 });
    expect(second.movedStart).toBe(true);
    expect(second.movedEnd).toBe(false);
  });

  it("does not fold a run onto one point when both its ends are near one other end", () => {
    const [out] = keepJoined(
      [
        run([
          [101, 100],
          [103, 100],
        ]),
      ],
      [{ x: 100, y: 100 }],
      6,
    );
    expect(out.points).toEqual([
      { x: 101, y: 100 },
      { x: 103, y: 100 },
    ]);
  });
});

describe("centreDuct, what it refuses", () => {
  it("does not centre a leg that lies outside the two sides", () => {
    // sides 16 apart (within the tolerance of a 20 pt section), both below the leg at y 99
    const idx = index([
      [0, 100, 300, 100],
      [0, 116, 300, 116],
    ]);
    const out = centreDuct(
      idx,
      [
        { x: 10, y: 99 },
        { x: 250, y: 99 },
      ],
      [20],
    );
    expect(out.centred).toEqual([false]);
    expect(out.points[0]).toEqual({ x: 10, y: 99 });
  });

  it("keeps two legs in line as given when only one finds its sides", () => {
    const idx = index([
      [0, 100, 150, 100],
      [0, 120, 150, 120],
    ]);
    const given = [
      { x: 10, y: 104 },
      { x: 100, y: 104 },
      { x: 300, y: 104 },
    ];
    const out = centreDuct(idx, given, [20]);
    expect(out.centred).toEqual([false, false]);
    expect(out.points).toEqual(given);
  });
});

describe("traceLine at tees", () => {
  it("stops where another line ends on the middle of the one followed", () => {
    // the vectors keep the main line whole: the branch only ends on it
    const idx = index([
      [0, 100, 200, 100],
      [100, 100, 100, 150],
    ]);
    expect(traceLine(idx, { x: 50, y: 101 }, 6, 0)).toEqual({
      points: [
        { x: 0, y: 100 },
        { x: 100, y: 100 },
      ],
      stops: ["end", "junction"],
    });
    expect(traceLine(idx, { x: 150, y: 101 }, 6, 0)).toEqual({
      points: [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      stops: ["junction", "end"],
    });
  });

  it("stops at a tee further along the walk, and at the foot of a branch", () => {
    const idx = index([
      [0, 0, 50, 0],
      [50, 0, 200, 0],
      [120, 0, 120, 40],
    ]);
    expect(traceLine(idx, { x: 10, y: 1 }, 6, 0)).toEqual({
      points: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
      ],
      stops: ["end", "junction"],
    });
    // followed from the branch, it ends on the main line's side
    expect(traceLine(idx, { x: 121, y: 20 }, 6, 0)).toEqual({
      points: [
        { x: 120, y: 0 },
        { x: 120, y: 40 },
      ],
      stops: ["junction", "end"],
    });
  });

  it("does not take a line crossing the one followed, or a piece along it, for a tee", () => {
    const idx = index([
      [0, 100, 200, 100],
      [100, 50, 100, 150],
      [60, 100, 140, 100],
    ]);
    expect(traceLine(idx, { x: 20, y: 101 }, 6, 0)?.stops).toEqual(["end", "end"]);
  });
});
