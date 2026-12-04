/**
 * The agent tools' view of the running app: the store's takeoff and catalog, and the drawings'
 * PDFs opened through the session (any drawing of the takeoff, not only the one in view).
 */

import { errorMessage } from "@rlpapp/shared/errors";
import { useStore } from "../../store";
import { readDocumentText } from "../documentRead";
import { magicArea } from "../pdf/magic";
import { crop, type Gray } from "../pdf/visual";
import { findVisual, rasterizePage, searchScale } from "../pdf/visualClient";
import { docVectors, ensureDocText, loadPdf, type OpenDoc } from "../session";
import type { Drawing } from "../types";
import { renderInBackground } from "./background";
import type { AgentContext, DrawingDoc, Region } from "./context";
import { renderPageView } from "./pageView";
import { ToolError } from "./toolTypes";
import { ViewLog } from "./viewLog";

/** Search rasters kept: one page of a sheet is ~10 MB of grey pixels. */
const MAX_RASTERS = 2;
const rasters = new Map<
  string,
  { entry: OpenDoc; raster: Promise<{ scale: number; gray: Gray }> }
>();

function searchRaster(entry: OpenDoc, page: number) {
  const key = `${entry.key}#${page}`;
  const cached = rasters.get(key);
  // the same path may have been parsed again since (a revision written over the file): a
  // raster is only good for the parsed document it was rendered from
  if (cached && cached.entry === entry) {
    // refresh its place in the eviction order
    rasters.delete(key);
    rasters.set(key, cached);
    return cached.raster;
  }
  const raster = (async () => {
    // through the renderer, which copies the page's vector paths before anything renders it
    // (pdf.js replaces them on render): rasterizing first would leave lines() without them
    const proxy = await entry.renderer.getPage(page);
    const size = entry.sizes[page];
    const scale = searchScale(size.w, size.h);
    return { scale, gray: await renderInBackground(() => rasterizePage(proxy, scale)) };
  })();
  rasters.delete(key);
  rasters.set(key, { entry, raster });
  void raster.catch(() => {
    if (rasters.get(key)?.raster === raster) rasters.delete(key);
  });
  while (rasters.size > MAX_RASTERS) {
    const oldest = rasters.keys().next().value;
    if (oldest === undefined || oldest === key) break;
    rasters.delete(oldest);
  }
  return raster;
}

function drawingDoc(entry: OpenDoc, drawing: Drawing): DrawingDoc {
  return {
    sizes: entry.sizes,
    text: (page) => ensureDocText(entry.key, page) ?? Promise.resolve([]),
    // every render here must finish with the window minimised or covered (see background.ts)
    view: (page, region, opts) =>
      renderInBackground(() =>
        renderPageView(entry.renderer, useStore.getState().project, drawing.id, page, region, opts),
      ),
    detectRoom: (page, seed, opts) =>
      renderInBackground(() => magicArea(entry.renderer, page, seed, entry.sizes[page], opts)),
    async findSimilar(page, box: Region, minScore) {
      const { scale, gray } = await searchRaster(entry, page);
      const tpl = crop(gray, box.x * scale, box.y * scale, box.w * scale, box.h * scale);
      const matches = await findVisual(gray, tpl, { minScore });
      return matches.map((m) => ({ x: m.cx / scale, y: m.cy / scale, score: m.score }));
    },
    lines: (page) => docVectors(entry, page),
  };
}

export const appContext: AgentContext = {
  // of the takeoff open now: what its pass saved, and the pictures of this session not saved yet
  seen: new ViewLog(() => {
    const { projectSession, project } = useStore.getState();
    return { session: projectSession, project };
  }),
  project: () => useStore.getState().project,
  // the agent's own edits are not a person's review of its suggestions (reviewLog.ts)
  commit: (mutate) => useStore.getState().commit(mutate, { byAgent: true }),
  catalog: () => useStore.getState().catalog,
  async doc(drawing) {
    if (!drawing.path) {
      throw new ToolError(`The drawing "${drawing.name}" has no PDF file on this machine.`);
    }
    try {
      return drawingDoc(await loadPdf(drawing.path), drawing);
    } catch (e) {
      throw new ToolError(
        `Could not open the PDF of "${drawing.name}": ${errorMessage(e, String(e))}`,
      );
    }
  },
  async documentText(document) {
    try {
      return await readDocumentText(document);
    } catch (e) {
      throw new ToolError(
        `Could not read the document "${document.name}": ${errorMessage(e, String(e))}`,
      );
    }
  },
  activePage: () => useStore.getState().page,
  memory: () => useStore.getState().refreshAgentMemory(),
  proposeMemory: (input) => useStore.getState().addAgentMemory(input, true),
  notify: (message) => useStore.getState().setStatus(message),
  // dev only, as `?pdf=`: `?plan=auto` lets an evaluation run pass the checkpoint with no one
  // there to approve it. The installed app always asks.
  autoApprovePlan: () =>
    import.meta.env.DEV && new URLSearchParams(window.location.search).get("plan") === "auto",
  // as the MCP server hands it out; the built-in agent's run binds its own (store/agentProjectBinding.ts)
  origin: "external",
};

/**
 * Write the pictures the agent got since its last pass tool into the takeoff, at the end of a
 * turn: by then the takeoff must hold them, since it is what is saved and what a reloaded page
 * comes back to. Not an edit of the user's: it makes no undo step (undoing to an earlier state
 * goes back to what was read by then), and it marks the takeoff as unsaved. Nothing happens with
 * no pass under way, or nothing new seen.
 */
export function saveAgentViews(): void {
  const { project } = useStore.getState();
  const next = appContext.seen.saveTo(project);
  if (next === project) return;
  useStore.setState({ project: next, dirty: true });
  appContext.seen.settle(next);
}
