import { switchDrawing } from "../lib/files";
import { useDoc } from "../lib/session";
import type { AiInventoryEntry, Project } from "../lib/types";
import { useStore } from "../store";
import { focusAiTarget } from "./AiReviewFocus";

/** Paper shown around the place an entry was read, in page points: a callout alone says little. */
const ORIGIN_MARGIN_PT = 24;

/** Whether the takeoff still has the drawing an inventory entry was read on. */
export function hasInventoryOrigin(
  project: Project,
  entry: Pick<AiInventoryEntry, "origin">,
): boolean {
  const origin = entry.origin;
  return origin !== undefined && project.drawings.some((d) => d.id === origin.drawingId);
}

/**
 * Shows on the canvas where the agent read an inventory entry: opens its drawing and page and
 * glides the camera to the region (the whole page when the entry has none), with the same
 * navigation the review uses for a marking. Resolves false, with a line in the status bar, when
 * there is nowhere to go: no origin recorded, the drawing removed, its PDF not open, or a page
 * the PDF no longer has (a newer revision).
 */
export async function showInventoryOrigin(
  entry: Pick<AiInventoryEntry, "origin">,
): Promise<boolean> {
  const origin = entry.origin;
  if (!origin) {
    useStore.getState().setStatus("A IA não registrou onde leu este item");
    return false;
  }
  if (!hasInventoryOrigin(useStore.getState().project, entry)) {
    useStore.getState().setStatus("A planta onde este item foi lido saiu do levantamento");
    return false;
  }
  if (useStore.getState().project.activeDrawingId !== origin.drawingId) {
    await switchDrawing(origin.drawingId);
  }
  const store = useStore.getState();
  const drawing = store.project.drawings.find((d) => d.id === origin.drawingId);
  // the switch asks for a missing PDF and may be cancelled: the viewer then shows another file
  const shown =
    store.project.activeDrawingId === origin.drawingId && useDoc.getState().path === drawing?.path;
  const size = shown ? useDoc.getState().sizes[origin.page] : undefined;
  if (!size) {
    store.setStatus(
      shown
        ? `A planta não tem mais a página ${origin.page + 1}, onde este item foi lido`
        : "Não foi possível abrir a planta onde este item foi lido",
    );
    return false;
  }
  const region = origin.region ?? { x: 0, y: 0, w: size.w, h: size.h };
  const margin = origin.region ? ORIGIN_MARGIN_PT : 0;
  focusAiTarget({
    drawingId: origin.drawingId,
    page: origin.page,
    box: {
      minX: region.x - margin,
      minY: region.y - margin,
      maxX: region.x + region.w + margin,
      maxY: region.y + region.h + margin,
    },
  });
  return true;
}
