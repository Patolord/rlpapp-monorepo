/**
 * The agent's tool for the drawing's own lines: given a point on a drawn run, the app follows
 * the PDF's vector paths and returns the run's exact polyline (traceLine.ts), which the run
 * tools take as is. Reads only.
 */
import { polylineLength } from "../geom";
import { pageScale } from "../quantities";
import { DRAWING_SCHEMA, optNum, PAGE_SCHEMA, POINT_SCHEMA, point } from "./args";
import { SNAP_RADIUS } from "./drawnLines";
import { assertOnPage, resolvePage } from "./target";
import { type AgentTool, json, r1, ToolError } from "./toolTypes";
import { traceLine } from "./traceLine";

/** Default gap bridged between the dashes of a dashed line, in page points. */
const DASH_GAP = 4;

const traceLineTool: AgentTool = {
  name: "trace_line",
  title: "Seguir linha da planta",
  description: `Follow a drawn line (a refrigerant line, a drain, a pipe) from a point on it, both ways, to where it ends or meets another line, and get its exact polyline from the PDF's own vectors. Give a point on the line (within ${SNAP_RADIUS} page points of it, taken from view_page); pass the returned points straight to add_markings, add_kit_run or add_vrf_runs instead of placing every bend by eye. It stops at a junction (a tee, a branch, lines drawn joined), so a run with branches comes back one stretch at a time: call again past the junction. Dashed lines are followed across their gaps up to max_gap. Check the result on view_page before using it: a line that touches a wall or a dimension line may run on along it. Not for rectangular ducts: they are drawn as two sides (add_duct_runs centres them itself).`,
  inputSchema: {
    type: "object",
    properties: {
      drawing: DRAWING_SCHEMA,
      page: PAGE_SCHEMA,
      point: { ...POINT_SCHEMA, description: "A point on the drawn line." },
      max_gap: {
        type: "number",
        minimum: 0,
        maximum: 20,
        description: `Largest gap between the dashes of a dashed line to cross, in page points (default ${DASH_GAP}; 0 follows solid lines only).`,
      },
    },
    required: ["point"],
  },
  readOnly: true,
  async run(args, ctx) {
    const target = await resolvePage(args, ctx);
    const at = point(args, "point");
    assertOnPage([at], target.size);
    const maxGap = optNum(args, "max_gap", { min: 0, max: 20 }) ?? DASH_GAP;
    const idx = await target.doc.lines(target.page);
    if (!idx || idx.count === 0) {
      throw new ToolError(
        "This page has no vector lines (a scan, or lines the PDF does not carry): there is nothing to follow. Place the run's points from view_page.",
      );
    }
    const traced = traceLine(idx, at, SNAP_RADIUS, maxGap);
    if (!traced) {
      throw new ToolError(
        `No drawn line passes within ${SNAP_RADIUS} page points of (${r1(at.x)}, ${r1(at.y)}). Zoom on the line with view_page and give a point on it.`,
      );
    }
    const scale = pageScale(ctx.project(), target.drawingId, target.page);
    const length = polylineLength(traced.points);
    return json({
      drawing: target.drawingId,
      page: target.page + 1,
      points: traced.points.map((p) => ({ x: r1(p.x), y: r1(p.y) })),
      ends: traced.stops,
      length_page_points: r1(length),
      length: scale ? Math.round((length / scale.pointsPerUnit) * 1000) / 1000 : null,
      unit: scale?.unit ?? null,
    });
  },
};

export const LINE_TOOLS: AgentTool[] = [traceLineTool];
