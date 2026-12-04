/**
 * What the agent has looked at closely enough to read, per drawing page. An agent that never
 * zooms into part of a sheet misses what is written only there: the first real takeoff left
 * out the antechamber grilles, specified only in callouts at the foot of the sheet. view_page
 * records each picture; review_takeoff reports the parts of the page never seen readable.
 *
 * The takeoff is what remembers: the pass keeps the cells seen (`AiWorkflow.viewed`, see
 * viewedCells.ts), and the log reads them from the takeoff open now, so a reloaded page, a
 * reopened file, an undo or another takeoff opened in its place all show what that takeoff holds.
 * The log itself only carries the pictures not saved yet. They are written with the next edit a
 * pass tool commits (`commitWithViews`), not one undo step per picture, and with no pass under
 * way they wait here for the one that starts.
 */
import type { Project } from "../types";
import type { AgentContext, PageSize, Region } from "./context";
import {
  cellRegion,
  cellsIn,
  coversCells,
  hasCell,
  pageGrid,
  unionCells,
  viewedCells,
  viewedPdfKey,
  withViewedCells,
} from "./viewedCells";

/** Picture pixels per page point from which text of a drawing is readable. */
export const READABLE_PX_PER_PT = 1.5;

export interface PageCoverage {
  /** Share of the page's cells seen at a readable zoom. */
  seen: number;
  /** Regions not seen yet, a row of adjacent cells merged into one. */
  unseen: Region[];
}

/** The takeoff the log is about, and what tells one opened takeoff from the next. */
export interface ViewLogTakeoff {
  /** Changes whenever another takeoff is opened, the same file again included. */
  session: unknown;
  project: Project;
}

/** Pictures of one page that the takeoff does not hold yet. */
interface Unsaved {
  drawingId: string;
  page: number;
  /** The PDF the drawing showed when they were taken (`viewedPdfKey`); null when unknown. */
  pdf: string | null;
  regions: Region[];
  /** The page's size, once a caller said it: without it the cells cannot be counted. */
  size?: PageSize;
}

export class ViewLog {
  private readonly unsaved = new Map<string, Unsaved>();
  private session: unknown;

  /** Without a takeoff the log only lives in memory, as a test of the coverage needs. */
  constructor(private readonly takeoff?: () => ViewLogTakeoff) {}

  /** The takeoff open now; what was seen on the one before it is dropped. */
  private open(): Project | null {
    const now = this.takeoff?.();
    if (!now) return null;
    if (now.session !== this.session) {
      this.session = now.session;
      this.unsaved.clear();
    }
    return now.project;
  }

  /** The unsaved pictures of a page that are of the PDF the drawing shows now. */
  private pending(project: Project | null, drawingId: string, page: number): Unsaved | null {
    const entry = this.unsaved.get(`${drawingId}#${page}`);
    return entry && entry.pdf === pdfOf(project, drawingId) ? entry : null;
  }

  /** A picture the agent got; only a readable one counts. Pass the page's size when known. */
  record(drawingId: string, page: number, region: Region, pxPerPt: number, size?: PageSize): void {
    if (pxPerPt < READABLE_PX_PER_PT) return;
    const project = this.open();
    const before = this.pending(project, drawingId, page);
    this.unsaved.set(`${drawingId}#${page}`, {
      drawingId,
      page,
      pdf: pdfOf(project, drawingId),
      regions: [...(before?.regions ?? []), region],
      size: size ?? before?.size,
    });
  }

  /** Which parts of a 0-based page were never in a readable picture. */
  coverage(drawingId: string, page: number, size: PageSize): PageCoverage {
    const project = this.open();
    const pending = this.pending(project, drawingId, page);
    if (pending) pending.size = size;
    const cells = unionCells(
      cellsIn(size, pending?.regions ?? []),
      project ? viewedCells(project, drawingId, page, size) : null,
    );
    const { cols, rows } = pageGrid(size);
    const unseen: Region[] = [];
    let seenCells = 0;
    for (let r = 0; r < rows; r++) {
      let run: Region | null = null;
      for (let c = 0; c < cols; c++) {
        if (hasCell(cells, r * cols + c)) {
          seenCells++;
          run = null;
          continue;
        }
        const cell = cellRegion(size, c, r);
        if (run) {
          run.w += cell.w;
        } else {
          run = cell;
          unseen.push(run);
        }
      }
    }
    return { seen: seenCells / (rows * cols), unseen };
  }

  /**
   * The takeoff with the pictures not saved yet written into its pass. The same project when
   * there is nothing new, or no pass to keep them (they stay here until one starts).
   */
  saveTo(project: Project): Project {
    this.open();
    if (!project.aiWorkflow) return project;
    let next = project;
    for (const entry of this.unsaved.values()) {
      if (!entry.size || entry.pdf !== pdfOf(next, entry.drawingId)) continue;
      const saved = viewedCells(next, entry.drawingId, entry.page, entry.size);
      const seen = cellsIn(entry.size, entry.regions);
      if (saved && coversCells(saved, seen)) continue;
      next = withViewedCells(
        next,
        entry.drawingId,
        entry.page,
        entry.size,
        unionCells(seen, saved),
      );
    }
    return next;
  }

  /** Forget the pictures the takeoff holds now: from here on it is the takeoff that remembers. */
  settle(project: Project): void {
    for (const [key, entry] of this.unsaved) {
      if (!entry.size || entry.pdf !== pdfOf(project, entry.drawingId)) continue;
      const saved = viewedCells(project, entry.drawingId, entry.page, entry.size);
      if (saved && coversCells(saved, cellsIn(entry.size, entry.regions))) this.unsaved.delete(key);
    }
  }
}

const pdfOf = (project: Project | null, drawingId: string): string | null => {
  const drawing = project?.drawings.find((d) => d.id === drawingId);
  return drawing ? viewedPdfKey(drawing) : null;
};

/**
 * Commit an edit of a pass tool together with the pictures seen since the last one: they ride on
 * its undo step. With no pass under way after the edit, only the edit is committed.
 */
export function commitWithViews(ctx: AgentContext, mutate: (p: Project) => Project): void {
  ctx.commit((p) => ctx.seen.saveTo(mutate(p)));
  ctx.seen.settle(ctx.project());
}
