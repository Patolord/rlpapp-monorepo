/**
 * What the eval sees of the reading: how much of each page the agent looked at closely enough
 * to read. The app keeps that log for itself (lib/agent/viewLog.ts, which write_handoff checks
 * before it closes the reading) and it is not part of the takeoff, so the eval keeps its own,
 * from what passes through it: every view_page answer says which region it showed and at how
 * many pixels per point, and the handoff that closes the reading names the pages it leaves out.
 */
import type { PageSize, Region } from "../agent/context";
import { ViewLog } from "../agent/viewLog";
import type { ToolCallSeen } from "./conversation";
import { type EvalHost, resultJson } from "./host";
import type { PageRead } from "./phaseQuality";

interface DrawingPage {
  drawingId: string;
  drawing: string;
  /** From 0. */
  page: number;
  size: PageSize;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Every page of the takeoff's drawings with its size, as get_takeoff lists them. */
export async function drawingPages(host: EvalHost): Promise<DrawingPage[]> {
  const takeoff = resultJson(await host.call("get_takeoff"));
  const drawings = Array.isArray(takeoff?.drawings) ? takeoff.drawings : [];
  const out: DrawingPage[] = [];
  for (const raw of drawings) {
    const d = raw as { id?: unknown; name?: unknown; pages?: unknown };
    if (typeof d.id !== "string" || !Array.isArray(d.pages)) continue;
    for (const [page, rawPage] of d.pages.entries()) {
      const p = rawPage as { width?: unknown; height?: unknown };
      const w = num(p.width);
      const h = num(p.height);
      if (w === null || h === null) continue;
      out.push({
        drawingId: d.id,
        drawing: typeof d.name === "string" ? d.name : d.id,
        page,
        size: { w, h },
      });
    }
  }
  return out;
}

export class ReadingWatch {
  private readonly seen = new ViewLog();
  private outOfScope = new Set<string>();

  constructor(
    private readonly drawings: readonly DrawingPage[],
    /** The drawing shown in the app: the one a page of out_of_scope means when it names none. */
    private readonly activeDrawingId: () => string | null,
  ) {}

  /** Take in one tool call of the agent; the ones that say nothing about the reading are ignored. */
  observe(call: ToolCallSeen): void {
    if (call.error || !call.result) return;
    if (call.name === "view_page") {
      const view = resultJson(call.result);
      const region = view?.region as Partial<Region> | undefined;
      const page = num(view?.page);
      const pxPerPt = num(view?.pixels_per_point);
      const [x, y, w, h] = [region?.x, region?.y, region?.w, region?.h].map(num);
      if (typeof view?.drawing !== "string" || page === null || pxPerPt === null) return;
      if (x === null || y === null || w === null || h === null) return;
      this.seen.record(view.drawing, page - 1, { x, y, w, h }, pxPerPt);
      return;
    }
    const input = (call.input ?? {}) as { phase?: unknown; out_of_scope?: unknown };
    if (call.name === "write_handoff" && input.phase === "reading") {
      // the handoff that was accepted says which pages the reading left out
      this.outOfScope = new Set();
      for (const raw of Array.isArray(input.out_of_scope) ? input.out_of_scope : []) {
        const entry = (raw ?? {}) as { drawing?: unknown; page?: unknown };
        const drawingId =
          typeof entry.drawing === "string" && entry.drawing
            ? entry.drawing
            : this.activeDrawingId();
        const page = num(entry.page);
        if (drawingId && page !== null) this.outOfScope.add(`${drawingId}#${page - 1}`);
      }
    }
  }

  /** Each page as the reading stands now. */
  pages(): PageRead[] {
    return this.drawings.map((p) => ({
      drawing: p.drawing,
      page: p.page + 1,
      seen: this.seen.coverage(p.drawingId, p.page, p.size).seen,
      ...(this.outOfScope.has(`${p.drawingId}#${p.page}`) ? { outOfScope: true } : {}),
    }));
  }
}
