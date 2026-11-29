import { type AiFocusTarget, zoneFilterForReviewSection } from "../lib/aiReviewPlan";
import { switchDrawing } from "../lib/files";
import { useStore } from "../store";
import { viewerApi } from "../viewerApi";

/**
 * Navigates the viewer to an AI review target (switching drawing and page when needed),
 * optionally selects markings in Select mode so they can be dragged or edited, and
 * smoothly zooms the camera to fit the target box.
 */
export function focusAiTarget(
  target: AiFocusTarget | null,
  opts?: { selectIds?: string[]; selectTool?: boolean },
): void {
  const apply = () => {
    const s = useStore.getState();
    if (opts?.selectTool) s.setTool("select");
    if (target) s.setPage(target.page);
    if (opts?.selectIds) s.setSelection(opts.selectIds);
    if (s.aiReviewOpen && s.aiReviewIsolate && s.aiReviewSectionKey !== null) {
      s.setZoneFilter(zoneFilterForReviewSection(s.aiReviewSectionKey));
    }
    if (target) viewerApi.current?.focusBox(target.box);
  };
  const activeDrawingId = useStore.getState().project.activeDrawingId;
  if (target?.drawingId && target.drawingId !== activeDrawingId) {
    void switchDrawing(target.drawingId).then(apply);
  } else {
    apply();
  }
}
