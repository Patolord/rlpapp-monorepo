import { describe, expect, it } from "vitest";
import { applyRevision } from "../align";
import { type Drawing, emptyProject, type Project } from "../types";
import {
  CELL_PT,
  cellsIn,
  coversCells,
  decodeCells,
  emptyCells,
  encodeCells,
  hasCell,
  pageGrid,
  pruneViewed,
  savedCells,
  unionCells,
  viewedCells,
  viewedPdfKey,
  withViewedCells,
} from "./viewedCells";

const A1 = { w: 2384, h: 1684 };
const drawing: Drawing = { id: "d1", path: "cloud://abc", name: "planta.pdf", pages: [] };

const inPass = (patch: Partial<Project> = {}): Project => ({
  ...emptyProject(),
  drawings: [drawing],
  activeDrawingId: "d1",
  aiWorkflow: { inventory: [] },
  ...patch,
});

describe("the cells of a page", () => {
  it("cuts the page in cells of 150 points, the last ones at its edge", () => {
    expect(pageGrid(A1)).toEqual({ cols: 16, rows: 12 });
    expect(pageGrid({ w: 10, h: 10 })).toEqual({ cols: 1, rows: 1 });
    expect(emptyCells(pageGrid(A1))).toHaveLength(24);
  });

  it("counts a cell as seen when its centre is in a picture", () => {
    const cells = cellsIn(A1, [{ x: 0, y: 0, w: 300, h: 150 }]);
    expect([0, 1, 2, 16].map((i) => hasCell(cells, i))).toEqual([true, true, false, false]);
  });

  it("survives being written to the file and read back", () => {
    const cells = cellsIn(A1, [
      { x: 0, y: 0, w: 450, h: 600 },
      { x: 1500, y: 900, w: 884, h: 784 },
    ]);
    const text = encodeCells(cells);
    // 192 cells in 32 characters: the regions themselves would take more with every picture
    expect(text).toHaveLength(32);
    expect(decodeCells(JSON.parse(JSON.stringify(text)))).toEqual(cells);
    expect(decodeCells("not base64 !")).toBeNull();
  });

  it("joins and compares two sets", () => {
    const left = cellsIn(A1, [{ x: 0, y: 0, w: 1200, h: 1684 }]);
    const right = cellsIn(A1, [{ x: 1200, y: 0, w: 1184, h: 1684 }]);
    const all = unionCells(left, right);
    expect(coversCells(all, left)).toBe(true);
    expect(coversCells(left, all)).toBe(false);
    expect(unionCells(left, null)).toBe(left);
    expect(coversCells(all, cellsIn(A1, [{ x: 0, y: 0, w: A1.w, h: A1.h }]))).toBe(true);
  });
});

describe("what the takeoff keeps of a page", () => {
  const whole = cellsIn(A1, [{ x: 0, y: 0, w: A1.w, h: A1.h }]);

  it("is read back for the same drawing, PDF and page size", () => {
    const saved = withViewedCells(inPass(), "d1", 2, A1, whole);
    expect(saved.aiWorkflow?.viewed).toEqual({
      d1: {
        pdf: "cloud://abc",
        pages: { 2: { cell: CELL_PT, cols: 16, rows: 12, seen: encodeCells(whole) } },
      },
    });
    const reopened: Project = JSON.parse(JSON.stringify(saved));
    expect(viewedCells(reopened, "d1", 2, A1)).toEqual(whole);
    expect(viewedCells(reopened, "d1", 0, A1)).toBeNull();
    expect(viewedCells(reopened, "d2", 2, A1)).toBeNull();
  });

  it("is not kept with no pass under way, nor for a drawing the takeoff does not have", () => {
    const idle = { ...inPass(), aiWorkflow: undefined };
    expect(withViewedCells(idle, "d1", 0, A1, whole)).toBe(idle);
    const project = inPass();
    expect(withViewedCells(project, "d9", 0, A1, whole)).toBe(project);
  });

  it("does not count for a page of another size, a grid of another cell size or a broken entry", () => {
    const entry = { cell: CELL_PT, cols: 16, rows: 12, seen: encodeCells(whole) };
    const grid = pageGrid(A1);
    expect(savedCells(entry, grid)).toEqual(whole);
    // the PDF was plotted again on another sheet size
    expect(savedCells(entry, pageGrid({ w: 3370, h: 2384 }))).toBeNull();
    expect(savedCells({ ...entry, cell: 100 }, grid)).toBeNull();
    expect(savedCells({ ...entry, cols: 12, rows: 16 }, grid)).toBeNull();
    expect(savedCells({ ...entry, seen: "AAAA" }, grid)).toBeNull();
    expect(savedCells({ ...entry, seen: "%%%" }, grid)).toBeNull();
    expect(savedCells({ ...entry, seen: 7 as unknown as string }, grid)).toBeNull();
    expect(savedCells(undefined, grid)).toBeNull();
  });

  it("does not count once the drawing points at another PDF", () => {
    const saved = withViewedCells(inPass(), "d1", 0, A1, whole);
    const moved: Project = { ...saved, drawings: [{ ...drawing, path: "cloud://other" }] };
    expect(viewedCells(moved, "d1", 0, A1)).toBeNull();
    // a page read on the new PDF does not bring back the ones read on the old
    const again = withViewedCells(withViewedCells(saved, "d1", 1, A1, whole), "d1", 0, A1, whole);
    expect(Object.keys(again.aiWorkflow?.viewed?.d1.pages ?? {})).toEqual(["0", "1"]);
    const onNew = withViewedCells({ ...again, drawings: moved.drawings }, "d1", 1, A1, whole);
    expect(onNew.aiWorkflow?.viewed?.d1).toMatchObject({ pdf: "cloud://other" });
    expect(Object.keys(onNew.aiWorkflow?.viewed?.d1.pages ?? {})).toEqual(["1"]);
  });

  it("tells a newer revision from the PDF it replaced, even at the same path", () => {
    expect(viewedPdfKey(drawing)).toBe("cloud://abc");
    expect(viewedPdfKey({ ...drawing, path: null })).toBe("");
    const revised = applyRevision(inPass(), "d1", {
      path: "cloud://abc",
      name: "planta.pdf",
      pageMap: [0],
      transforms: [null],
      pageCount: 1,
      now: 1234,
    }).drawings[0];
    expect(viewedPdfKey(revised)).toBe("cloud://abc@1234");
  });
});

describe("pruning what was read", () => {
  const whole = cellsIn(A1, [{ x: 0, y: 0, w: A1.w, h: A1.h }]);
  const other: Drawing = { id: "d2", path: "cloud://def", name: "corte.pdf", pages: [] };
  const read = (): Project =>
    withViewedCells(
      withViewedCells(inPass({ drawings: [drawing, other] }), "d1", 0, A1, whole),
      "d2",
      0,
      A1,
      whole,
    );

  it("keeps everything while the drawings and their PDFs are the same", () => {
    const project = read();
    expect(pruneViewed(project)).toBe(project);
    const idle = { ...emptyProject(), drawings: [drawing] };
    expect(pruneViewed(idle)).toBe(idle);
  });

  it("drops a removed drawing's pages and keeps the others", () => {
    const project = read();
    const pruned = pruneViewed({ ...project, drawings: [other] });
    expect(Object.keys(pruned.aiWorkflow?.viewed ?? {})).toEqual(["d2"]);
    const none = pruneViewed({ ...project, drawings: [] });
    expect(none.aiWorkflow).toEqual({ inventory: [] });
  });

  it("drops the pages of a drawing whose PDF was replaced by a revision", () => {
    const revised = applyRevision(read(), "d1", {
      path: "cloud://rev-b",
      name: "planta-revB.pdf",
      pageMap: [0],
      transforms: [null],
      pageCount: 1,
      now: 99,
    });
    expect(Object.keys(pruneViewed(revised).aiWorkflow?.viewed ?? {})).toEqual(["d2"]);
  });
});
