/**
 * Which drawing and page a tool call is about. The agent names pages as people do (from 1) and
 * may leave the drawing out to mean the one shown in the app.
 */
import type { Pt } from "../geom";
import { NO_LOCATION } from "../quantities";
import { activeDrawing, type Drawing, drawingOf, type Project } from "../types";
import { optNum, optStr } from "./args";
import type { AgentContext, DrawingDoc, PageSize } from "./context";
import type { Target } from "./edits";
import { r1, ToolError } from "./toolTypes";

export interface ResolvedPage extends Target {
  drawing: Drawing;
  doc: DrawingDoc;
  size: PageSize;
}

export function resolveDrawing(args: Record<string, unknown>, ctx: AgentContext): Drawing {
  const project = ctx.project();
  const id = optStr(args, "drawing");
  const drawing = id ? drawingOf(project, id) : activeDrawing(project);
  if (!drawing) {
    throw new ToolError(
      id
        ? `No drawing with id "${id}". Call get_takeoff for the drawings of this takeoff.`
        : "No drawing is open in the app. Ask the user to open the PDFs of the takeoff first.",
    );
  }
  return drawing;
}

/** The drawing, its opened PDF and the 0-based page a call names (default: the page in view). */
export async function resolvePage(
  args: Record<string, unknown>,
  ctx: AgentContext,
): Promise<ResolvedPage> {
  const drawing = resolveDrawing(args, ctx);
  const asked = optNum(args, "page", { min: 1 });
  if (asked !== undefined && !Number.isInteger(asked)) {
    throw new ToolError('"page" must be a whole number (pages start at 1).');
  }
  // the default is the page in view when the call arrived, not when the PDF finished loading
  const inView = drawing.id === ctx.project().activeDrawingId ? ctx.activePage() : 0;
  const doc = await ctx.doc(drawing);
  const page = asked !== undefined ? asked - 1 : inView;
  const size = doc.sizes[page];
  if (!size) {
    throw new ToolError(
      `"${drawing.name}" has ${doc.sizes.length} page(s); page ${page + 1} does not exist.`,
    );
  }
  return { drawing, drawingId: drawing.id, doc, page, size };
}

/**
 * Apply an edit to the takeoff as it is at this moment, provided it still holds the drawing the
 * call resolved. Loading a PDF or tracing a room takes time, and the user may open another
 * takeoff or remove the drawing meanwhile: an edit must never land on a takeoff it was not
 * computed for. Throws (and changes nothing) when the drawing is gone.
 */
export function editOnDrawing<T extends { project: Project }>(
  ctx: AgentContext,
  drawingId: string,
  edit: (project: Project) => T,
): T {
  const out: { result?: T } = {};
  ctx.commit((p) => {
    if (!drawingOf(p, drawingId)) return p;
    out.result = edit(p);
    return out.result.project;
  });
  if (!out.result) {
    throw new ToolError(
      "The takeoff changed while this call was running: the drawing it was aimed at is no longer part of the open takeoff. Nothing was marked. Call get_takeoff and start again.",
    );
  }
  return out.result;
}

/** Refuses points outside the page: a marking there counts but cannot be seen or reviewed. */
export function assertOnPage(pts: readonly Pt[], size: PageSize): void {
  const off = pts.find((p) => p.x < 0 || p.y < 0 || p.x > size.w || p.y > size.h);
  if (off) {
    throw new ToolError(
      `The point (${r1(off.x)}, ${r1(off.y)}) is off the page, which is ${r1(size.w)} × ${r1(size.h)} points.`,
    );
  }
}

/**
 * Refuses an edit whose location (the `location_id` a call checked before it waited for the
 * drawing) is no longer in the takeoff it is about to change: a marking would point at nothing.
 * Undefined and "Sem local" ask for no location and always pass.
 */
export function assertLocationKept(project: Project, locationId: string | undefined): void {
  if (locationId === undefined || locationId === NO_LOCATION) return;
  if (project.locations.some((l) => l.id === locationId)) return;
  throw new ToolError(
    `The location "${locationId}" was removed from the takeoff while this call was running. Nothing was marked. Call get_takeoff and start again.`,
  );
}
