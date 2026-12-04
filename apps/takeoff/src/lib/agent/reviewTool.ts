/**
 * review_takeoff: the check of a pass before it is reported, putting together what was read and
 * not marked (scope.ts), what was never looked at (viewLog.ts) and what the marked lines lack
 * (coverage.ts). The same review decides whether the check may close the pass (finishCheck.ts).
 */
import { mergeCatalog } from "../catalog";
import type { AgentContext } from "./context";
import { type CoverageReport, RUN_REACH_M, reviewCoverage } from "./coverage";
import { type ExpectedEntry, inventoryGaps, type PageSeen, unviewedGaps } from "./scope";
import { type AgentTool, json, ToolError } from "./toolTypes";

export const reviewTakeoff: AgentTool = {
  name: "review_takeoff",
  title: "Revisar o levantamento",
  description: `Check the takeoff for what first passes usually leave out, before you report: what the sheet asks for and is not marked (the inventory saved with update_inventory, or expected when you pass it), parts of a page you never looked at closely enough to read, equipment with no run of its own system within ${RUN_REACH_M} m (refrigerant lines, drains and ducts are part of the takeoff, not extras), markings outside every location, lines off the catalog while it has similar materials, lines on no discipline tab, and lengths on pages without a scale. Also the totals per discipline (lines, pieces, length). Each gap comes with a key that stays the same while the gap stands. Fix every gap; one the drawing itself explains may stay with a reason, which in a pass goes to finish_check under the gap's key (it is what closes the pass, and it runs this same review), and outside a pass goes in your report.`,
  inputSchema: {
    type: "object",
    properties: {
      expected: {
        type: "array",
        description:
          "Your inventory of the sheet, when it is not saved with update_inventory (the saved one is used when this is left out): one entry per schedule row and per callout (a note with a leader naming a grille, louver, fan, detector...), including callouts at the foot or side of the sheet.",
        items: {
          type: "object",
          properties: {
            source: {
              type: "string",
              description:
                'Where you read it and what it says: "Quadro: SS-05 (x3)", "Chamada: grelha 50x30 insuflamento antecâmara".',
            },
            item_id: { type: "string", description: "The line that quantifies it." },
            kit_id: {
              type: "string",
              description: "The kit that quantifies it, in place of a line.",
            },
            quantity: {
              type: "number",
              description: "Pieces written on the sheet or counted on the plan (count lines).",
            },
            note: {
              type: "string",
              description: "Why it is not marked: another sheet, by others, a doubt for the user.",
            },
          },
          required: ["source"],
        },
      },
    },
  },
  readOnly: true,
  async run(args, ctx) {
    return json(await reviewTakeoffNow(ctx, expectedEntries(args)));
  },
};

/**
 * The review of the takeoff as it stands: every gap (inventory, unread parts of the pages,
 * what the marked lines lack), each with its key, and the totals. One function on purpose:
 * what review_takeoff lists is exactly what finish_check holds the closing of a pass to.
 * `expected` is an inventory passed for this one review; the saved one stands in without it.
 */
export async function reviewTakeoffNow(
  ctx: AgentContext,
  expected?: readonly ExpectedEntry[],
): Promise<CoverageReport> {
  const project = ctx.project();
  const saved = project.aiWorkflow?.inventory;
  const inventory = expected ?? (saved && saved.length > 0 ? saved : undefined);
  // the pages worked on: those with markings, else the one shown
  const keys = new Set(project.measurements.map((m) => `${m.drawingId}#${m.page}`));
  if (keys.size === 0 && project.activeDrawingId) {
    keys.add(`${project.activeDrawingId}#${ctx.activePage()}`);
  }
  const pages: PageSeen[] = [];
  for (const key of keys) {
    const [drawingId, pageText] = key.split("#");
    const drawing = project.drawings.find((d) => d.id === drawingId);
    if (!drawing) continue;
    const page = Number(pageText);
    const size = (await ctx.doc(drawing)).sizes[page];
    if (!size) continue;
    pages.push({
      drawingId,
      drawingName: drawing.name,
      page,
      coverage: ctx.seen.coverage(drawingId, page, size),
    });
  }
  const report = reviewCoverage(project, mergeCatalog(ctx.catalog()));
  return {
    ...report,
    gaps: [...inventoryGaps(project, inventory), ...unviewedGaps(pages), ...report.gaps],
  };
}

/** The expected list of review_takeoff, checked entry by entry; undefined when not passed. */
function expectedEntries(args: Record<string, unknown>): ExpectedEntry[] | undefined {
  if (args.expected === undefined) return undefined;
  if (!Array.isArray(args.expected)) throw new ToolError('"expected" must be a list.');
  return args.expected.map((raw, i) => {
    if (!raw || typeof raw !== "object") throw new ToolError(`expected[${i}] must be an object.`);
    const e = raw as Record<string, unknown>;
    const text = (k: string) => (typeof e[k] === "string" ? (e[k] as string).trim() : "");
    const source = text("source");
    if (!source) throw new ToolError(`expected[${i}] needs "source".`);
    const quantity = typeof e.quantity === "number" && e.quantity >= 0 ? e.quantity : undefined;
    return {
      source,
      ...(text("item_id") ? { itemId: text("item_id") } : {}),
      ...(text("kit_id") ? { kitId: text("kit_id") } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(text("note") ? { note: text("note") } : {}),
    };
  });
}
