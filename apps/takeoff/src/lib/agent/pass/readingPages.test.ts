import {
  SERVER_READING_MAX_TEXT_CHARS,
  SERVER_READING_MAX_TILES_PER_PAGE,
} from "@rlpapp/shared/takeoff/agentServerReading";
import { describe, expect, it } from "vitest";
import type { Drawing } from "../../types";
import type { DrawingDoc, PageSize } from "../context";
import { textRun } from "../testContext";
import { cellsIn, coversCells } from "../viewedCells";
import { READABLE_PX_PER_PT } from "../viewLog";
import { viewScale } from "../viewMath";
import {
  pageTextLines,
  pageTiles,
  readingBoundsRefusal,
  readingPages,
  TILE_OVERLAP_PT,
  TILE_PX,
} from "./readingPages";

const A4: PageSize = { w: 595, h: 842 };
const A1: PageSize = { w: 2384, h: 1684 };
const A0: PageSize = { w: 3370, h: 2384 };

describe("the pictures of a page sent for the reading on the server", () => {
  it.each([
    ["A4", A4, 2],
    ["A1", A1, 12],
    ["A0", A0, 20],
    ["a title strip", { w: 400, h: 300 }, 1],
  ])("cuts an %s sheet into readable pictures that cover it whole", (_name, size, count) => {
    const tiles = pageTiles(size);
    expect(tiles).toHaveLength(count);
    expect(count).toBeLessThanOrEqual(SERVER_READING_MAX_TILES_PER_PAGE);
    for (const tile of tiles) {
      // the zoom view_page renders this region at, by the rule the view log counts with
      expect(viewScale(tile, TILE_PX)).toBeGreaterThanOrEqual(READABLE_PX_PER_PT);
      expect(tile.x).toBeGreaterThanOrEqual(0);
      expect(tile.y).toBeGreaterThanOrEqual(0);
      expect(tile.x + tile.w).toBeLessThanOrEqual(size.w + 0.11);
      expect(tile.y + tile.h).toBeLessThanOrEqual(size.h + 0.11);
    }
    // every cell of the page's grid is inside a picture
    const whole = cellsIn(size, [{ x: 0, y: 0, w: size.w, h: size.h }]);
    expect(coversCells(cellsIn(size, tiles), whole)).toBe(true);
  });

  it("makes neighbouring pictures share a strip, so a label on the cut is whole in one", () => {
    const [first, second] = pageTiles(A1);
    expect(first.x + first.w - second.x).toBeCloseTo(TILE_OVERLAP_PT, 0);
  });
});

describe("the text of a page sent with its pictures", () => {
  it("gives one run per line with the page coordinates of its centre, in reading order", () => {
    const text = pageTextLines([
      textRun("GRELHA  50x30", 300.04, 120),
      textRun("SS-05", 100, 120),
      textRun("   ", 10, 10),
      textRun("ESCALA 1:50", 900, 40.26),
    ]);
    expect(text).toBe("ESCALA 1:50 @ 900,40.3\nSS-05 @ 100,120\nGRELHA 50x30 @ 300,120");
  });

  it("is empty for a page with no selectable text", () => {
    expect(pageTextLines([])).toBe("");
  });

  it("is cut at a whole line to what a page may carry", () => {
    const runs = Array.from({ length: 4000 }, (_, i) => textRun(`ETIQUETA-${i}`, 100, i));
    const text = pageTextLines(runs);
    expect(text.length).toBeLessThanOrEqual(SERVER_READING_MAX_TEXT_CHARS);
    expect(text.length).toBeGreaterThan(SERVER_READING_MAX_TEXT_CHARS - 40);
    expect(text.split("\n").every((line) => /^ETIQUETA-\d+ @ 100,\d+$/.test(line))).toBe(true);
  });
});

describe("whether a takeoff fits the reading on the server", () => {
  const drawing = (id: string): Drawing => ({
    id,
    path: `${id}.pdf`,
    name: `${id}.pdf`,
    pages: [],
  });
  const doc = (sizes: PageSize[]) => ({ sizes }) as DrawingDoc;

  it("lists every page of every drawing in the takeoff's order", () => {
    const pages = readingPages([
      { drawing: drawing("a"), doc: doc([A1, A4]) },
      { drawing: drawing("b"), doc: doc([A4]) },
    ]);
    expect(pages.map((p) => [p.index, p.drawing.id, p.page, p.tiles.length])).toEqual([
      [0, "a", 0, 12],
      [1, "a", 1, 2],
      [2, "b", 0, 2],
    ]);
    expect(readingBoundsRefusal(pages)).toBeNull();
  });

  it("refuses a takeoff with nothing to read, too many pages or a page too large", () => {
    expect(readingBoundsRefusal([])).toBe("o takeoff não tem páginas para ler");
    const many = readingPages([{ drawing: drawing("a"), doc: doc(Array(41).fill(A4)) }]);
    expect(readingBoundsRefusal(many)).toContain("41 páginas");
    const huge = readingPages([
      { drawing: drawing("mural"), doc: doc([A4, { w: 5000, h: 4000 }]) },
    ]);
    expect(readingBoundsRefusal(huge)).toBe(
      "a página 2 de mural.pdf é grande demais para a leitura no servidor",
    );
  });
});
