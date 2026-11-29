import { describe, expect, it } from "vitest";
import type { Box, Pt } from "./geom";
import {
  compactLabelText,
  compactZoneText,
  hitTestPlacedLabels,
  LABEL_METRICS,
  type LabelRequest,
  layoutLabels,
  overlapArea,
} from "./labelLayout";
import { SYMBOL_LABEL_OFFSET } from "./markingShapes";
import { zoneLabelRequest } from "./overlay";

/** Monospace-like fixed width per char for deterministic tests. */
const CHAR_W = 6.6;
const measure = (s: string) => s.length * CHAR_W;
const VIEW: Box = { minX: 0, minY: 0, maxX: 800, maxY: 600 };

const runReq = (
  id: string,
  points: Pt[],
  text: string,
  extra: Partial<LabelRequest> = {},
): LabelRequest => ({
  id,
  text,
  color: "#22c55e",
  geometry: { kind: "polyline", points },
  priority: 3,
  order: 100,
  pinned: false,
  ...extra,
});

const symReq = (
  id: string,
  at: Pt,
  text: string,
  extra: Partial<LabelRequest> = {},
): LabelRequest => ({
  id,
  text,
  color: "#38bdf8",
  geometry: { kind: "symbol", at, offset: SYMBOL_LABEL_OFFSET, beside: true },
  priority: 3,
  order: 0,
  pinned: false,
  ...extra,
});

describe("compactLabelText & compactZoneText", () => {
  it("shortens long VRF and duct labels while preserving key identifiers", () => {
    expect(
      compactLabelText("Cond. 4 HP · Linha principal SSC-05 · 22.45 m", {
        tag: "Cond. 4 HP",
        label: "Linha principal SSC-05",
        kind: "linear",
      }),
    ).toBe("Cond. 4 HP · 22.45 m");

    expect(
      compactLabelText("Evap. 0,8 HP · SS-04A · 6.23 m", {
        tag: "Evap. 0,8 HP",
        label: "SS-04A",
        kind: "linear",
      }),
    ).toBe("SS-04A · 6.23 m");

    expect(
      compactLabelText("50×30 · INSUF. ANTE CÂMARA · 1.27 m", {
        tag: "50×30",
        label: "INSUF. ANTE CÂMARA",
        kind: "linear",
      }),
    ).toBe("50×30 · 1.27 m");
  });

  it("handles count symbols, unscaled runs, and minimal labels", () => {
    expect(compactLabelText("GR 50x30", { label: "GR 50x30", kind: "count" })).toBeUndefined();
    expect(
      compactLabelText("VE-01 · 1.200 m³/h", { label: "VE-01 · 1.200 m³/h", kind: "count" }),
    ).toBe("VE-01");
    expect(compactLabelText("100 pt · sem escala", { kind: "linear" })).toBe("100 pt");
    expect(compactLabelText("6.55 m", { kind: "linear" })).toBeUndefined();
  });

  it("shortens long zone names without repeating short ones", () => {
    expect(compactZoneText("Unidade FINAL 2")).toBeUndefined();
    expect(compactZoneText("Sala de Máquinas Principal Sul")).toBe("Sala de Máquinas…");
    expect(compactZoneText(null)).toBeUndefined();
  });

  it("builds zone labels with only the location name and no square meters", () => {
    const pts: Pt[] = [
      { x: 100, y: 100 },
      { x: 400, y: 100 },
      { x: 400, y: 300 },
      { x: 100, y: 300 },
    ];
    const view = { zoom: 1, x: 0, y: 0 };
    const req = zoneLabelRequest(
      "z1",
      view,
      pts,
      { id: "loc1", name: "Unidade FINAL 2", color: "#22c55e" },
      { selected: false, hover: false },
    );
    expect(req?.text).toBe("Unidade FINAL 2");
    expect(req?.compactText).toBeUndefined();
    expect(zoneLabelRequest("z2", view, pts, null, { selected: false, hover: false })).toBeNull();
  });
});

describe("layoutLabels", () => {
  const baseOpts = {
    mode: "auto" as const,
    compact: false,
    metrics: LABEL_METRICS.md,
    viewport: VIEW,
    measureText: measure,
  };

  it("keeps an isolated run label on its midpoint with no leader line", () => {
    const req = runReq(
      "r1",
      [
        { x: 100, y: 200 },
        { x: 300, y: 200 },
      ],
      "6.55 m",
    );
    const res = layoutLabels([req], baseOpts);
    expect(res.total).toBe(1);
    expect(res.hidden).toBe(0);
    expect(res.placed).toHaveLength(1);
    expect(res.placed[0].center).toEqual({ x: 200, y: 200 });
    expect(res.placed[0].leaderTo).toBeUndefined();
  });

  it("separates parallel close vertical runs without overlapping", () => {
    const r1 = runReq(
      "r1",
      [
        { x: 200, y: 100 },
        { x: 200, y: 300 },
      ],
      "4.15 m",
    );
    const r2 = runReq(
      "r2",
      [
        { x: 210, y: 100 },
        { x: 210, y: 300 },
      ],
      "4.12 m",
    );
    const res = layoutLabels([r1, r2], baseOpts);
    expect(res.placed).toHaveLength(2);
    expect(res.hidden).toBe(0);
    expect(overlapArea(res.placed[0].box, res.placed[1].box)).toBe(0);
  });

  it("separates two adjacent count symbols onto opposite sides", () => {
    const s1 = symReq("s1", { x: 200, y: 200 }, "GR 50x30");
    const s2 = symReq("s2", { x: 208, y: 206 }, "GR 50x30");
    const res = layoutLabels([s1, s2], baseOpts);
    expect(res.placed).toHaveLength(2);
    expect(res.hidden).toBe(0);
    expect(overlapArea(res.placed[0].box, res.placed[1].box)).toBe(0);
  });

  it("slides an L-shaped run label onto its clear leg when the midpoint is occupied", () => {
    const blocker = symReq("b1", { x: 200, y: 200 }, "SS-04A", { priority: 1, pinned: true });
    // Midpoint of L-shape is right at the corner (200, 200), but the left vertical leg is wide open
    const lRun = runReq(
      "l1",
      [
        { x: 200, y: 50 },
        { x: 200, y: 200 },
        { x: 350, y: 200 },
      ],
      "Cond. 4 HP · 22.45 m",
    );
    const res = layoutLabels([blocker, lRun], baseOpts);
    expect(res.placed).toHaveLength(2);
    const [pA, pB] = res.placed;
    expect(overlapArea(pA.box, pB.box)).toBe(0);
  });

  it("labels the visible segment of a long run when zoomed onto one end", () => {
    const longRun = runReq(
      "long",
      [
        { x: -1200, y: 300 },
        { x: 400, y: 300 },
      ],
      "22.45 m",
    );
    const res = layoutLabels([longRun], baseOpts);
    expect(res.placed).toHaveLength(1);
    expect(res.placed[0].center.x).toBeGreaterThan(0);
    expect(res.placed[0].center.x).toBeLessThan(400);
  });

  it("auto mode guarantees zero pairwise overlap in a dense cluster and falls back to compact or hides", () => {
    const reqs: LabelRequest[] = [];
    for (let i = 0; i < 20; i++) {
      const y = 120 + (i % 5) * 14;
      const x = 150 + Math.floor(i / 5) * 20;
      const full = `Cond. 4 HP · Linha principal SSC-${i} · 22.45 m`;
      reqs.push(
        runReq(
          `m${i}`,
          [
            { x, y },
            { x: x + 90, y },
          ],
          full,
          {
            compactText: `Cond. 4 HP · 22.45 m`,
          },
        ),
      );
    }
    const res = layoutLabels(reqs, {
      ...baseOpts,
      viewport: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
    });
    expect(res.total).toBe(20);
    expect(res.placed.length).toBeGreaterThan(0);
    expect(res.hidden).toBeGreaterThan(0);
    expect(res.placed.length + res.hidden).toBe(20);
    // Every pair of placed labels must be strictly non-overlapping
    for (let i = 0; i < res.placed.length; i++) {
      for (let j = i + 1; j < res.placed.length; j++) {
        expect(overlapArea(res.placed[i].box, res.placed[j].box)).toBe(0);
      }
    }
  });

  it("always shows hovered label in full text on top of everything, even in dense auto or hover mode", () => {
    const reqs: LabelRequest[] = Array.from({ length: 12 }, (_, i) =>
      runReq(
        `m${i}`,
        [
          { x: 180, y: 200 },
          { x: 260, y: 200 },
        ],
        `Evap. 1,25 HP · SS-0${i} · 5.35 m`,
        {
          compactText: `SS-0${i} · 5.35 m`,
          hover: i === 7,
          pinned: i === 7,
          priority: i === 7 ? 0 : 3,
        },
      ),
    );
    const autoRes = layoutLabels(reqs, { ...baseOpts, compact: true });
    const topAuto = autoRes.placed.at(-1);
    expect(topAuto?.id).toBe("m7");
    expect(topAuto?.text).toBe("Evap. 1,25 HP · SS-07 · 5.35 m");
    expect(topAuto?.hover).toBe(true);

    const hoverRes = layoutLabels(reqs, { ...baseOpts, mode: "hover" });
    expect(hoverRes.placed).toHaveLength(1);
    expect(hoverRes.placed[0].id).toBe("m7");
    expect(hoverRes.placed[0].text).toBe("Evap. 1,25 HP · SS-07 · 5.35 m");
  });

  it("mode 'all' places every label while minimizing overlap, and 'off' places none", () => {
    const reqs = Array.from({ length: 6 }, (_, i) =>
      symReq(`s${i}`, { x: 200 + i * 2, y: 200 }, `E-0${i}`),
    );
    const allRes = layoutLabels(reqs, { ...baseOpts, mode: "all" });
    expect(allRes.placed).toHaveLength(6);
    expect(allRes.hidden).toBe(0);

    const offRes = layoutLabels(reqs, { ...baseOpts, mode: "off" });
    expect(offRes.placed).toHaveLength(0);
    expect(offRes.total).toBe(0);
  });

  it("skips dimmed outside-zone-filter labels in auto mode unless pinned", () => {
    const dimmed = runReq(
      "out",
      [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
      ],
      "3.00 m",
      { dimmed: true, alpha: 0.18 },
    );
    const inside = runReq(
      "in",
      [
        { x: 100, y: 200 },
        { x: 200, y: 200 },
      ],
      "4.00 m",
    );
    const res = layoutLabels([dimmed, inside], baseOpts);
    expect(res.placed.map((p) => p.id)).toEqual(["in"]);
  });

  it("moves a zone label to an open corner when top-center is taken by a measurement", () => {
    const zonePts: Pt[] = [
      { x: 100, y: 100 },
      { x: 420, y: 100 },
      { x: 420, y: 340 },
      { x: 100, y: 340 },
    ];
    const zone: LabelRequest = {
      id: "z1",
      text: "Unidade FINAL 2",
      color: "#22c55e",
      geometry: {
        kind: "zone",
        points: zonePts,
        box: { minX: 100, minY: 100, maxX: 420, maxY: 340 },
      },
      priority: 4,
      order: 200,
      pinned: false,
    };
    // Measurement sitting right across the top-center of the zone
    const pipe = runReq(
      "p1",
      [
        { x: 220, y: 115 },
        { x: 300, y: 115 },
      ],
      "Evap. 0,8 HP · SS-04A · 6.23 m",
    );
    const res = layoutLabels([zone, pipe], baseOpts);
    expect(res.placed).toHaveLength(2);
    const placedZone = res.placed.find((p) => p.id === "z1")!;
    const placedPipe = res.placed.find((p) => p.id === "p1")!;
    expect(overlapArea(placedZone.box, placedPipe.box)).toBe(0);
    // Zones never draw leader lines
    expect(placedZone.leaderTo).toBeUndefined();
  });

  it("keeps a hovered pill anchored at stickyCenter so expanding does not jump away", () => {
    const sticky = { x: 240, y: 170 };
    const req = runReq(
      "r1",
      [
        { x: 200, y: 200 },
        { x: 280, y: 200 },
      ],
      "50×30 · INSUF. ANTE CÂMARA · 1.27 m",
      {
        compactText: "50×30 · 1.27 m",
        hover: true,
        pinned: true,
        priority: 0,
        stickyCenter: sticky,
      },
    );
    const res = layoutLabels([req], { ...baseOpts, compact: true });
    expect(res.placed).toHaveLength(1);
    expect(res.placed[0].center).toEqual(sticky);
    expect(res.placed[0].text).toBe("50×30 · INSUF. ANTE CÂMARA · 1.27 m");
    // Displaced from the line at y=200, so it draws a leader line down to the run
    expect(res.placed[0].leaderTo).toEqual({ x: 240, y: 200 });
  });

  it("places a visible label for a zoomed area polygon whose centroid is off-screen", () => {
    const bigAreaPts: Pt[] = [
      { x: -2000, y: -2000 },
      { x: 600, y: -2000 },
      { x: 600, y: 600 },
      { x: -2000, y: 600 },
    ];
    const req: LabelRequest = {
      id: "a1",
      text: "120.00 m²",
      color: "#f97316",
      geometry: { kind: "polygon", points: bigAreaPts, anchor: { x: -700, y: -700 } },
      priority: 1,
      order: 500,
      pinned: true,
      selected: true,
    };
    const res = layoutLabels([req], baseOpts);
    expect(res.placed).toHaveLength(1);
    const c = res.placed[0].center;
    expect(c.x).toBeGreaterThan(0);
    expect(c.x).toBeLessThan(600);
    expect(c.y).toBeGreaterThan(0);
    expect(c.y).toBeLessThan(600);
  });

  it("hitTestPlacedLabels picks the top-most placed label containing the pointer", () => {
    const res = layoutLabels(
      [
        runReq(
          "back",
          [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
          "5.00 m",
        ),
        runReq(
          "front",
          [
            { x: 100, y: 100 },
            { x: 200, y: 100 },
          ],
          "5.00 m",
          { hover: true, pinned: true, priority: 0 },
        ),
      ],
      { ...baseOpts, mode: "all" },
    );
    const front = res.placed.find((p) => p.id === "front")!;
    expect(hitTestPlacedLabels(res.placed, front.center)?.id).toBe("front");
    expect(hitTestPlacedLabels(res.placed, { x: 5, y: 5 })).toBeNull();
  });
});
