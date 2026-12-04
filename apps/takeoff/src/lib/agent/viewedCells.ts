/**
 * What the agent read, as the takeoff keeps it (`AiWorkflow.viewed`): per drawing page, the
 * cells of the page's grid seen at a readable zoom, one bit each. A few hundred cells are tens
 * of bytes, where the list of every picture's region would grow with each look. Pure: the log
 * of the running session (viewLog.ts) reads and writes it through here.
 */
import type { AiViewedDrawing, AiViewedPage, Drawing, Project } from "../types";
import type { PageSize, Region } from "./context";

/** Side of the cells the page is checked in, in page points. */
export const CELL_PT = 150;

export interface PageGrid {
  cols: number;
  rows: number;
}

export function pageGrid(size: PageSize): PageGrid {
  return {
    cols: Math.max(1, Math.ceil(size.w / CELL_PT)),
    rows: Math.max(1, Math.ceil(size.h / CELL_PT)),
  };
}

/** The cell at a column and row, cut at the page's edge. */
export function cellRegion(size: PageSize, col: number, row: number): Region {
  const x = col * CELL_PT;
  const y = row * CELL_PT;
  return { x, y, w: Math.min(CELL_PT, size.w - x), h: Math.min(CELL_PT, size.h - y) };
}

/** Cells as bits, row by row: cell `row * cols + col` is bit `i % 8` of byte `i >> 3`. */
export type CellBits = Uint8Array;

export const emptyCells = (grid: PageGrid): CellBits =>
  new Uint8Array(Math.ceil((grid.cols * grid.rows) / 8));

export const hasCell = (bits: CellBits, i: number): boolean =>
  (bits[i >> 3] & (1 << (i & 7))) !== 0;

/** The cells whose centre is inside one of the regions: what those pictures showed. */
export function cellsIn(size: PageSize, regions: readonly Region[]): CellBits {
  const grid = pageGrid(size);
  const bits = emptyCells(grid);
  if (regions.length === 0) return bits;
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      const cell = cellRegion(size, col, row);
      const cx = cell.x + cell.w / 2;
      const cy = cell.y + cell.h / 2;
      if (regions.some((v) => cx >= v.x && cx <= v.x + v.w && cy >= v.y && cy <= v.y + v.h)) {
        const i = row * grid.cols + col;
        bits[i >> 3] |= 1 << (i & 7);
      }
    }
  }
  return bits;
}

/** Cells in either set (same grid). */
export function unionCells(a: CellBits, b: CellBits | null): CellBits {
  return b ? a.map((byte, i) => byte | b[i]) : a;
}

/** Whether every cell of `part` is in `whole` (same grid). */
export const coversCells = (whole: CellBits, part: CellBits): boolean =>
  part.every((byte, i) => (byte & ~whole[i]) === 0);

export const encodeCells = (bits: CellBits): string => btoa(String.fromCharCode(...bits));

/** The bits of a saved string, or null when it is not base64. */
export function decodeCells(text: string): CellBits | null {
  try {
    return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/**
 * Which PDF a drawing shows: its file and, once replaced by a newer revision, when. Saved with
 * what was read on it, so a drawing pointed at another file was not read.
 */
export function viewedPdfKey(drawing: Drawing): string {
  const replacedAt = drawing.revisions?.at(-1)?.replacedAt;
  return `${drawing.path ?? ""}${replacedAt === undefined ? "" : `@${replacedAt}`}`;
}

/**
 * The saved cells of a page, when the entry was counted on this grid; null for another page
 * size or cell size, or a malformed entry: a page that cannot be proved read was not.
 */
export function savedCells(entry: AiViewedPage | undefined, grid: PageGrid): CellBits | null {
  if (
    !entry ||
    entry.cell !== CELL_PT ||
    entry.cols !== grid.cols ||
    entry.rows !== grid.rows ||
    typeof entry.seen !== "string"
  ) {
    return null;
  }
  const bits = decodeCells(entry.seen);
  return bits && bits.length === emptyCells(grid).length ? bits : null;
}

/** What the takeoff holds for a 0-based page of a drawing as it is now; null when nothing does. */
export function viewedCells(
  project: Project,
  drawingId: string,
  page: number,
  size: PageSize,
): CellBits | null {
  const saved = project.aiWorkflow?.viewed?.[drawingId];
  const drawing = project.drawings.find((d) => d.id === drawingId);
  if (!saved || !drawing || saved.pdf !== viewedPdfKey(drawing)) return null;
  return savedCells(saved.pages?.[page], pageGrid(size));
}

/**
 * The takeoff with a page's cells saved in its pass. The same project when no pass is under way
 * (there is nothing to save them in) or the drawing does not exist.
 */
export function withViewedCells(
  project: Project,
  drawingId: string,
  page: number,
  size: PageSize,
  bits: CellBits,
): Project {
  const workflow = project.aiWorkflow;
  const drawing = project.drawings.find((d) => d.id === drawingId);
  if (!workflow || !drawing) return project;
  const pdf = viewedPdfKey(drawing);
  const before = workflow.viewed?.[drawingId];
  const entry: AiViewedDrawing = {
    pdf,
    pages: {
      // pages read on another PDF do not carry over to this one
      ...(before?.pdf === pdf ? before.pages : {}),
      [page]: { cell: CELL_PT, ...pageGrid(size), seen: encodeCells(bits) },
    },
  };
  return {
    ...project,
    aiWorkflow: { ...workflow, viewed: { ...workflow.viewed, [drawingId]: entry } },
  };
}

/**
 * The takeoff without what was read on drawings that are gone or point at another PDF since.
 * The same project when everything saved still holds.
 */
export function pruneViewed(project: Project): Project {
  const workflow = project.aiWorkflow;
  if (!workflow?.viewed) return project;
  const drawings = new Map(project.drawings.map((d) => [d.id, d]));
  const kept = Object.entries(workflow.viewed).filter(([id, saved]) => {
    const drawing = drawings.get(id);
    return drawing !== undefined && saved?.pdf === viewedPdfKey(drawing);
  });
  if (kept.length === Object.keys(workflow.viewed).length) return project;
  const { viewed: _stale, ...rest } = workflow;
  return {
    ...project,
    aiWorkflow: { ...rest, ...(kept.length > 0 ? { viewed: Object.fromEntries(kept) } : {}) },
  };
}
