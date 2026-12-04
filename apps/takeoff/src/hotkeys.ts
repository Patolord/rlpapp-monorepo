import { useEffect } from "react";
import { pickAndOpenPdf, saveProject } from "./lib/files";
import { isEditableTarget } from "./lib/platform";
import { useDoc } from "./lib/session";
import { type Tool, useStore } from "./store";
import { viewerApi } from "./viewerApi";
import { duplicateOffset } from "./viewport";

const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  h: "pan",
  c: "count",
  l: "linear",
  a: "area",
  r: "rect",
  m: "magic",
  k: "calibrate",
  z: "zone",
  t: "kit",
  d: "duct",
  y: "vrf",
};

export function hasTextSelection(): boolean {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
}

export function selectableContainer(node: EventTarget | Node | null): HTMLElement | null {
  if (!node || typeof Element === "undefined") return null;
  const el =
    node instanceof Element
      ? node
      : "parentElement" in node && node.parentElement instanceof Element
        ? node.parentElement
        : null;
  return el?.closest<HTMLElement>(".select-text") ?? null;
}

export function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e)) {
        if (e.key === "Escape") (e.target as HTMLElement).blur();
        return;
      }
      const s = useStore.getState();
      const api = viewerApi.current;
      const ctrl = e.ctrlKey || e.metaKey;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

      if (ctrl) {
        switch (key) {
          case "z":
            e.preventDefault();
            if (e.shiftKey) s.redo();
            else s.undo();
            return;
          case "y":
            e.preventDefault();
            s.redo();
            return;
          case "s":
            e.preventDefault();
            void saveProject(e.shiftKey);
            return;
          case "o":
            e.preventDefault();
            void pickAndOpenPdf();
            return;
          case "e":
            e.preventDefault();
            if (e.shiftKey) s.setReportOpen(true);
            // on the Planilha page itself, Ctrl+E exports (SheetPage catches it first)
            else s.setWorkspace("sheet");
            return;
          case "a": {
            const container =
              selectableContainer(e.target) ??
              (hasTextSelection()
                ? selectableContainer(window.getSelection()?.anchorNode ?? null)
                : null);
            if (container) {
              e.preventDefault();
              const range = document.createRange();
              range.selectNodeContents(container);
              const sel = window.getSelection();
              sel?.removeAllRanges();
              sel?.addRange(range);
              return;
            }
            e.preventDefault();
            api?.selectAllOnPage();
            return;
          }
          case "c":
            // text selected in the UI (e.g. chat) or nothing selected on the canvas: leave to the system
            if (hasTextSelection() || s.selection.length === 0) return;
            e.preventDefault();
            s.copySelection();
            return;
          case "v":
            // Shift: same page coordinates (identical floors); else centred on the cursor
            e.preventDefault();
            s.pasteClipboard(e.shiftKey ? null : (api?.cursorPage() ?? null));
            return;
          case "d":
            e.preventDefault();
            s.duplicateSelection(duplicateOffset());
            return;
          case "k":
            e.preventDefault();
            s.setPaletteOpen(!s.paletteOpen);
            return;
          case "b":
            e.preventDefault();
            // Ctrl+Shift+B: the takeoff's files on the left; Ctrl+B: the side panel
            if (e.shiftKey) s.setFilesOpen(!s.filesOpen);
            else s.setSidebarOpen(!s.sidebarOpen);
            return;
          case "n":
            e.preventDefault();
            s.setNewProjectOpen(true);
            return;
          default:
            return;
        }
      }

      switch (key) {
        case "F1":
          e.preventDefault();
          s.setAboutOpen(!s.aboutOpen);
          return;
        case "Escape":
          if (api?.cancelDrag()) return;
          if (s.aboutOpen) {
            s.setAboutOpen(false);
            return;
          }
          if (s.newProjectOpen) {
            s.setNewProjectOpen(false);
            return;
          }
          if (s.kitsEditorOpen) {
            s.setKitsEditorOpen(false);
            return;
          }
          if (s.vrfBrandsEditorOpen) {
            s.setVrfBrandsEditorOpen(false);
            return;
          }
          if (s.kitPickerOpen) {
            s.setKitPickerOpen(false);
            return;
          }
          if (api?.hasDraft()) api.cancelDraft();
          else if (s.similarPreview) s.setSimilarPreview(null);
          else if (s.calibration) s.setCalibration(null);
          else if (s.pendingDuct || s.ductEditIds) {
            s.setPendingDuct(null);
            s.setDuctEditIds(null);
          } else if (s.pendingVrf || s.vrfEditIds) {
            s.setPendingVrf(null);
            s.setVrfEditIds(null);
          } else if (s.pendingZone) s.setPendingZone(null);
          else if (s.paletteOpen) s.setPaletteOpen(false);
          else if (s.legendCandidates) s.setLegendCandidates(null);
          else if (s.scalePickerOpen) s.setScalePickerOpen(false);
          else if (s.selection.length) s.setSelection([]);
          else s.setTool("select");
          return;
        case "Enter":
          // stop the keypress that would otherwise submit a dialog mounted by finishDraft
          e.preventDefault();
          if (s.similarPreview) s.acceptSimilar();
          else api?.finishDraft();
          return;
        case "Backspace":
          // the last drawn point, else the vertex under the pointer, else the selection
          if (api?.hasDraft()) api.popDraft();
          else if (!api?.removeHoveredVertex()) api?.deleteSelection();
          return;
        case "Delete":
          if (!api?.removeHoveredVertex()) api?.deleteSelection();
          return;
        case "s":
          s.toggleSnap();
          return;
        case "o":
          s.toggleOrtho();
          return;
        case "f":
          api?.fit();
          return;
        case "+":
        case "=":
          api?.zoomBy(1.25);
          return;
        case "-":
          api?.zoomBy(0.8);
          return;
        case "ArrowDown":
          e.preventDefault();
          s.stepActiveItem(1);
          return;
        case "ArrowUp":
          e.preventDefault();
          s.stepActiveItem(-1);
          return;
        case "PageDown":
        case "]":
          s.setPage(Math.min(useDoc.getState().numPages - 1, s.page + 1));
          return;
        case "PageUp":
        case "[":
          s.setPage(Math.max(0, s.page - 1));
          return;
        case "e":
          s.setEstimateOpen(true);
          return;
        case "n": {
          const kind = s.project.items.find((i) => i.id === s.activeItemId)?.kind ?? "count";
          s.addItem({ kind });
          return;
        }
        default:
          break;
      }
      if (key === "z" && e.shiftKey) {
        s.setFillsVisible(!s.fillsVisible);
        return;
      }
      if (key === "l" && e.shiftKey) {
        s.cycleLabelMode();
        return;
      }
      if (TOOL_KEYS[key]) {
        s.setTool(TOOL_KEYS[key]);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
