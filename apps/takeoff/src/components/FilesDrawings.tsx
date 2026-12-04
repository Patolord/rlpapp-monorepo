import clsx from "clsx";
import { FileText, FileUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "../lib/dialogs";
import { pickAndOpenPdf, replaceDrawingPdf, switchDrawing } from "../lib/files";
import { mod } from "../lib/platform";
import { dropDoc } from "../lib/session";
import { useStore } from "../store";
import { FilesFolder, matchesFilter } from "./FilesFolder";

/** Where a dragged row would land: above or below the row under the pointer. */
interface DropSpot {
  id: string;
  side: "before" | "after";
}

/** Pixels the pointer must travel before a press on a row becomes a drag (a click otherwise). */
const DRAG_THRESHOLD = 5;

/**
 * The Plantas folder of the takeoff's files: one row per planta (PDF); markings and locations
 * belong to the chosen one. Rows can be dragged to reorder the plantas (the order is saved with
 * the takeoff). Dragging uses pointer events, not HTML5 drag and drop: Tauri's window drop
 * handler (dragDropEnabled, which opens PDFs dropped on the window) swallows HTML5 drag events
 * inside the webview.
 */
export function FilesDrawings({ filter }: { filter: string }) {
  const drawings = useStore((s) => s.project.drawings);
  const activeId = useStore((s) => s.project.activeDrawingId);
  const measurements = useStore((s) => s.project.measurements);
  const onSheet = useStore((s) => s.workspace === "sheet");
  const { removeDrawing, moveDrawing, setWorkspace } = useStore.getState();
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropSpot | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  /** Press in progress: which row, where it started, and whether it turned into a drag. */
  const press = useRef<{ id: string; y: number; dragging: boolean } | null>(null);

  // with many plantas, keep the one shown in view (it may change from the agent or a hotkey)
  useEffect(() => {
    if (!activeId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-row-id="${activeId}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  const shown = drawings.filter((d) => matchesFilter(d.name, filter));
  // reordering a filtered list would be guesswork about the hidden rows
  const canDrag = !filter && drawings.length > 1;

  const showDrawing = (id: string) => {
    setWorkspace("drawings");
    if (id !== activeId) void switchDrawing(id);
  };
  const marks = (id: string) => measurements.filter((m) => m.drawingId === id).length;

  /** Row under the pointer and the half of it the pointer is on. */
  const spotAt = (clientY: number): DropSpot | null => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-row-id]") ?? [];
    for (const el of rows) {
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) {
        return {
          id: el.dataset.rowId ?? "",
          side: clientY < r.top + r.height / 2 ? "before" : "after",
        };
      }
    }
    const last = rows[rows.length - 1];
    if (last && clientY > last.getBoundingClientRect().bottom) {
      return { id: last.dataset.rowId ?? "", side: "after" };
    }
    return null;
  };
  const dropAt = (from: string, spot: DropSpot) => {
    if (spot.id === from) return;
    const ids = drawings.map((d) => d.id);
    const i = ids.indexOf(spot.id);
    const beforeId = spot.side === "before" ? spot.id : (ids[i + 1] ?? null);
    moveDrawing(from, beforeId);
  };

  // The whole row is the press target: a release without movement shows the planta, a press
  // that moves past the threshold drags the row.
  const onPointerDown = (e: React.PointerEvent<HTMLLIElement>, id: string) => {
    if (e.button !== 0) return;
    if ((e.target as Element).closest("[data-no-drag]")) return;
    press.current = { id, y: e.clientY, dragging: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLLIElement>) => {
    const p = press.current;
    if (!p || !canDrag) return;
    if (!p.dragging) {
      if (Math.abs(e.clientY - p.y) < DRAG_THRESHOLD) return;
      p.dragging = true;
      setDragId(p.id);
    }
    const spot = spotAt(e.clientY);
    if (spot?.id !== drop?.id || spot?.side !== drop?.side) setDrop(spot);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLLIElement>) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (p.dragging) {
      const spot = spotAt(e.clientY);
      if (spot) dropAt(p.id, spot);
    } else {
      showDrawing(p.id);
    }
    setDragId(null);
    setDrop(null);
  };
  const onPointerCancel = () => {
    press.current = null;
    setDragId(null);
    setDrop(null);
  };

  return (
    <div ref={listRef}>
      <FilesFolder
        label="Plantas"
        count={filter ? shown.length : drawings.length}
        filtering={!!filter}
        addLabel={`Adicionar plantas (PDF) (${mod("O")})`}
        onAdd={() => void pickAndOpenPdf()}
        empty="Os PDFs dos desenhos, onde se marca o levantamento."
      >
        {shown.map((d) => {
          const active = d.id === activeId && !onSheet;
          const n = marks(d.id);
          const over = drop?.id === d.id && dragId !== d.id ? drop.side : null;
          return (
            <li
              key={d.id}
              data-row-id={d.id}
              onPointerDown={(e) => onPointerDown(e, d.id)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              title={canDrag ? "Arraste para reordenar as plantas" : undefined}
              className={clsx(
                "group relative flex h-7 touch-none select-none items-center gap-1 rounded pl-5 pr-1 text-xs",
                active
                  ? "bg-neutral-800 font-medium text-neutral-100"
                  : "text-neutral-300 hover:bg-neutral-800/60 hover:text-neutral-100",
                dragId === d.id && "cursor-grabbing opacity-40",
                // insertion marker on the side the row would land
                over === "before" && "shadow-[0_-2px_0_0_var(--color-brand)]",
                over === "after" && "shadow-[0_2px_0_0_var(--color-brand)]",
              )}
            >
              <button
                type="button"
                aria-current={active ? "page" : undefined}
                title={`${d.name} · ${n} ${n === 1 ? "marcação" : "marcações"}`}
                onClick={(e) => {
                  // mouse presses are handled on the row (pointer up); this covers the keyboard
                  if (e.detail === 0 && !active) showDrawing(d.id);
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                <FileText
                  size={14}
                  className={clsx("shrink-0", active ? "text-orange-400" : "text-neutral-500")}
                />
                <span className="truncate">{d.name}</span>
              </button>
              <span className="shrink-0 font-mono text-[11px] text-neutral-500 group-hover:hidden group-focus-within:hidden">
                {n || ""}
              </span>
              <button
                type="button"
                data-no-drag
                aria-label={`Substituir a planta ${d.name} por nova revisão`}
                title={`Substituir por nova revisão… (mantém as marcações${d.revisions?.length ? `; ${d.revisions.length} revisão(ões) anterior(es)` : ""})`}
                onClick={(e) => {
                  e.stopPropagation();
                  void replaceDrawingPdf(d.id);
                }}
                className="hidden shrink-0 rounded p-0.5 text-neutral-500 hover:text-orange-300 group-hover:block group-focus-within:block"
              >
                <FileUp size={13} />
              </button>
              <button
                type="button"
                data-no-drag
                aria-label={`Remover a planta ${d.name}`}
                title="Remover esta planta do takeoff (apaga suas marcações e locais)"
                onClick={(e) => {
                  e.stopPropagation();
                  void confirmDialog(
                    `Remover a planta "${d.name}" do takeoff?${n ? ` ${n} marcações serão apagadas.` : ""}`,
                  ).then((ok) => {
                    if (ok) {
                      removeDrawing(d.id);
                      if (d.path) dropDoc(d.path);
                    }
                  });
                }}
                className="hidden shrink-0 rounded p-0.5 text-neutral-500 hover:text-red-400 group-hover:block group-focus-within:block"
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </FilesFolder>
    </div>
  );
}
