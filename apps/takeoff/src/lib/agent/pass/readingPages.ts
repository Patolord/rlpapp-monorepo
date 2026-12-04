/**
 * What the editor sends of each page for the reading run on the server: pictures that cover the
 * whole page at the zoom the agent reads at, and the page's text with positions. Pure: which
 * regions, which lines and whether a takeoff fits the bounds; rendering and sending them is
 * pageUpload.ts.
 *
 * The pictures are the ones `view_page` gives (the same render, `DrawingDoc.view`), cut so that
 * each is readable by the rule the view log counts with (`READABLE_PX_PER_PT`): a page read
 * this way was seen whole.
 */
import {
  SERVER_READING_MAX_PAGES,
  SERVER_READING_MAX_TEXT_CHARS,
  SERVER_READING_MAX_TILES_PER_PAGE,
} from "@rlpapp/shared/takeoff/agentServerReading";
import type { TextBox } from "../../pdf/text";
import type { Drawing } from "../../types";
import type { DrawingDoc, PageSize, Region } from "../context";
import { r1 } from "../toolTypes";
import { READABLE_PX_PER_PT } from "../viewLog";

/**
 * Longest side of a picture, in pixels: the largest square the model takes without scaling it
 * down (about 1.15 megapixels), so every pixel sent is a pixel read.
 */
export const TILE_PX = 1072;
/** Longest side of the region a picture shows, in page points: `TILE_PX` of it stay readable. */
export const TILE_MAX_PT = 710;
/** What two neighbouring pictures share, so a label on the cut is whole in one of them. */
export const TILE_OVERLAP_PT = 36;

/** Start and length of the pieces a side of `length` points is cut in, all of the same length. */
function cuts(length: number): { at: number; size: number }[] {
  const n = Math.max(1, Math.ceil((length - TILE_OVERLAP_PT) / (TILE_MAX_PT - TILE_OVERLAP_PT)));
  if (n === 1) return [{ at: 0, size: length }];
  const size = (length + (n - 1) * TILE_OVERLAP_PT) / n;
  return Array.from({ length: n }, (_, i) => ({ at: i * (size - TILE_OVERLAP_PT), size }));
}

/** The regions that cover a page, row by row, each one readable in a picture of `TILE_PX`. */
export function pageTiles(size: PageSize): Region[] {
  const tiles: Region[] = [];
  for (const row of cuts(size.h)) {
    for (const col of cuts(size.w)) {
      tiles.push({ x: r1(col.at), y: r1(row.at), w: r1(col.size), h: r1(row.size) });
    }
  }
  return tiles;
}

/** Whether a picture of a tile is one the agent can read text on. */
export const readableTile = (pxPerPt: number): boolean => pxPerPt >= READABLE_PX_PER_PT;

/**
 * The page's text as the server hands it to the model: one run per line as `text @ x,y` (the
 * centre, in page points), in reading order as `read_text` gives them, cut at whole lines to
 * what a page may carry. Empty for a page with no selectable text.
 */
export function pageTextLines(runs: readonly TextBox[]): string {
  const lines: string[] = [];
  let length = 0;
  for (const run of [...runs].sort((a, b) => a.cy - b.cy || a.cx - b.cx)) {
    const text = run.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const line = `${text} @ ${r1(run.cx)},${r1(run.cy)}`;
    if (length + line.length + 1 > SERVER_READING_MAX_TEXT_CHARS) break;
    lines.push(line);
    length += line.length + 1;
  }
  return lines.join("\n");
}

/** One page to send: where it is in the takeoff and the regions its pictures show. */
export interface ReadingPage {
  /** Place in the takeoff's reading order: drawing by drawing, page by page. */
  index: number;
  drawing: Drawing;
  doc: DrawingDoc;
  /** 0-based page of the drawing's PDF. */
  page: number;
  size: PageSize;
  tiles: Region[];
}

/** Every page of the drawings given, in the takeoff's order. */
export function readingPages(
  drawings: readonly { drawing: Drawing; doc: DrawingDoc }[],
): ReadingPage[] {
  const pages: ReadingPage[] = [];
  for (const { drawing, doc } of drawings) {
    for (const [page, size] of doc.sizes.entries()) {
      pages.push({ index: pages.length, drawing, doc, page, size, tiles: pageTiles(size) });
    }
  }
  return pages;
}

/**
 * Why these pages cannot be read on the server, for the user (pt-BR); null when they fit. Known
 * from the pages' sizes alone, before anything is rendered or sent.
 */
export function readingBoundsRefusal(pages: readonly ReadingPage[]): string | null {
  if (pages.length === 0) return "o takeoff não tem páginas para ler";
  if (pages.length > SERVER_READING_MAX_PAGES) {
    return `o takeoff tem ${pages.length} páginas e a leitura no servidor lê até ${SERVER_READING_MAX_PAGES} por passada`;
  }
  const large = pages.find((p) => p.tiles.length > SERVER_READING_MAX_TILES_PER_PAGE);
  if (large) {
    return `a página ${large.page + 1} de ${large.drawing.name} é grande demais para a leitura no servidor`;
  }
  return null;
}
