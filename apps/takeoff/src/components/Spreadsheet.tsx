import clsx from "clsx";
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { colLetters } from "../lib/xlsxPreview/formula";
import type { CellView, Edge, SheetView } from "../lib/xlsxPreview/sheetView";

/** Width of the row-number column and height of the column-letter row, at 100%. */
const ROW_HEADER = 40;
const COL_HEADER = 20;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5] as const;
type Zoom = "fit" | (typeof ZOOMS)[number];
const EXCEL_GREEN = "#217346";

const edgeCss = (e: Edge | null, scale: number) =>
  e ? `${Math.max(1, Math.round(e.width * scale))}px ${e.style} ${e.color}` : undefined;

/** What the page lets one do with the cells: which can be typed into, and what typing does. */
export interface SpreadsheetEditing {
  /** The text to start editing a cell with, or null when the cell cannot be edited. */
  editStart(sheet: string, cell: CellView): string | null;
  /** Apply what was typed; a message when it was refused (the editor then stays open). */
  commit(sheet: string, cell: CellView, text: string): string | null;
}

interface Editor {
  address: string;
  text: string;
  error: string | null;
}

function Cell({
  cell,
  scale,
  selected,
  editable,
  editor,
  onPointerDown,
  onDoubleClick,
  onEditorChange,
  onEditorKey,
  onEditorBlur,
}: {
  cell: CellView;
  scale: number;
  selected: boolean;
  editable: boolean;
  editor: Editor | null;
  onPointerDown: (c: CellView) => void;
  onDoubleClick: (c: CellView) => void;
  onEditorChange: (text: string) => void;
  onEditorKey: (e: KeyboardEvent<HTMLInputElement>) => void;
  onEditorBlur: () => void;
}) {
  const td: CSSProperties = {
    padding: 0,
    background: cell.fill,
    borderRight: edgeCss(cell.right, scale),
    borderBottom: edgeCss(cell.bottom, scale),
    borderTop: edgeCss(cell.top, scale),
    borderLeft: edgeCss(cell.left, scale),
    verticalAlign: cell.vAlign,
    outline: selected ? `2px solid ${EXCEL_GREEN}` : undefined,
    outlineOffset: -2,
    overflow: cell.spill || editor ? "visible" : "hidden",
    position: editor ? "relative" : undefined,
    cursor: editable ? "text" : "cell",
  };
  const font: CSSProperties = {
    fontFamily: `${cell.fontFamily}, Arial, sans-serif`,
    fontSize: `${(cell.fontSize * 4 * scale) / 3}px`,
    fontWeight: cell.bold ? 700 : 400,
    fontStyle: cell.italic ? "italic" : undefined,
    textDecoration: cell.underline ? "underline" : undefined,
    color: cell.color,
    lineHeight: 1.15,
  };
  const pad = `0 ${Math.max(1, Math.round(2 * scale))}px`;
  return (
    <td
      data-address={cell.address}
      colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
      rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
      style={td}
      // a translucent tint over the cell, so its own fill (the chosen BDI's yellow) still shows
      className={clsx(
        editable && !editor && "hover:shadow-[inset_0_0_0_999px_rgba(37,99,235,0.1)]",
      )}
      onPointerDown={(e) => {
        if (e.button === 0 && !editor) onPointerDown(cell);
      }}
      onDoubleClick={() => onDoubleClick(cell)}
    >
      {editor ? (
        <>
          <input
            autoFocus
            value={editor.text}
            onChange={(e) => onEditorChange(e.target.value)}
            onKeyDown={onEditorKey}
            onBlur={onEditorBlur}
            aria-label={`Editar ${cell.address}`}
            style={{
              ...font,
              padding: pad,
              textAlign: cell.hAlign,
              width: Math.max(cell.width * scale, 120),
              height: cell.height * scale,
              outline: `2px solid ${editor.error ? "#dc2626" : EXCEL_GREEN}`,
              outlineOffset: -2,
            }}
            className="absolute top-0 left-0 z-[3] bg-white text-black"
          />
          {editor.error && (
            <div className="absolute top-full left-0 z-[4] mt-0.5 w-64 rounded bg-red-600 px-2 py-1 text-[11px] leading-snug whitespace-normal text-white shadow">
              {editor.error}
            </div>
          )}
        </>
      ) : cell.prefix ? (
        <div style={{ ...font, padding: pad }} className="flex justify-between whitespace-pre">
          <span>{cell.prefix}</span>
          <span>{cell.text}</span>
        </div>
      ) : (
        <div
          style={{
            ...font,
            padding: pad,
            textAlign: cell.hAlign,
            whiteSpace: cell.wrap ? "pre-wrap" : "pre",
            overflow: "hidden",
            maxHeight: cell.height * scale,
            width: cell.spill ? cell.spill * scale : undefined,
            position: cell.spill ? "relative" : undefined,
          }}
        >
          {cell.text}
        </div>
      )}
    </td>
  );
}

/** For every position of the sheet, the drawn cell that covers it (merged areas included). */
function coverMap(sheet: SheetView): Map<string, CellView> {
  const out = new Map<string, CellView>();
  for (const row of sheet.rows) {
    for (const c of row.cells) {
      for (let r = c.row; r < c.row + c.rowSpan; r++) {
        for (let k = c.col; k < c.col + c.colSpan; k++) out.set(`${r}:${k}`, c);
      }
    }
  }
  return out;
}

/**
 * A spreadsheet drawn from a workbook, used like Excel: click or arrow keys to move, the
 * formula bar shows what the cell holds, Enter/F2/double click or just typing edits the cells
 * the page allows (Enter or Tab commits, Esc cancels), Ctrl+C copies a value. Zoom and sheet
 * tabs as in Excel. The cells come from `lib/xlsxPreview/sheetView.ts`; what an edit changes is
 * the page's business (`editing`).
 */
export function Spreadsheet({
  sheets,
  editing,
  onSelect,
  selectionExtra,
}: {
  sheets: SheetView[];
  editing?: SpreadsheetEditing;
  /** The selected cell changed (null: none, or another tab). */
  onSelect?: (sheet: string, cell: CellView | null) => void;
  /** Shown at the end of the formula bar, about the selected cell. */
  selectionExtra?: ReactNode;
}) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [selected, setSelected] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const [areaWidth, setAreaWidth] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  const sheet = sheets[Math.min(active, sheets.length - 1)];
  const cover = useMemo(() => (sheet ? coverMap(sheet) : new Map<string, CellView>()), [sheet]);
  const byAddress = useMemo(() => {
    const m = new Map<string, CellView>();
    for (const c of cover.values()) m.set(c.address, c);
    return m;
  }, [cover]);
  const current = selected ? (byAddress.get(selected) ?? null) : null;

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAreaWidth(el.clientWidth));
    ro.observe(el);
    setAreaWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // a new workbook (the takeoff or the options changed) keeps the tab by name
  const names = sheets.map((s) => s.name).join("\n");
  const activeName = useRef(sheet?.name);
  activeName.current = sheet?.name;
  useEffect(() => {
    const i = names.split("\n").indexOf(activeName.current ?? "");
    setActive(i === -1 ? 0 : i);
  }, [names]);

  const sheetName = sheet?.name ?? "";
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  useEffect(() => {
    onSelectRef.current?.(sheetName, current);
  }, [sheetName, current]);

  // keep the selected cell in view
  useEffect(() => {
    if (!selected) return;
    grid.current
      ?.querySelector(`[data-address="${selected}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  if (!sheet) return null;

  const natural = ROW_HEADER + sheet.columns.reduce((s, w) => s + w, 0);
  const fitScale = areaWidth > 0 ? Math.min(1.5, Math.max(0.3, (areaWidth - 2) / natural)) : 1;
  const scale = zoom === "fit" ? fitScale : zoom;
  const px = (v: number) => Math.round(v * scale);
  const lastRow = sheet.rows.length;
  const lastCol = sheet.columns.length;

  const canEdit = (c: CellView) => editing?.editStart(sheet.name, c) != null;
  const focusGrid = () => grid.current?.focus({ preventScroll: true });

  /** The cell one step away from the selection, past the selection's merged span. */
  const step = (dr: number, dc: number): string | null => {
    const from = current ?? byAddress.get("A1");
    if (!from) return null;
    let r = dr > 0 ? from.row + from.rowSpan : dr < 0 ? from.row - 1 : from.row;
    let c = dc > 0 ? from.col + from.colSpan : dc < 0 ? from.col - 1 : from.col;
    r = Math.min(Math.max(r, 1), lastRow);
    c = Math.min(Math.max(c, 1), lastCol);
    return cover.get(`${r}:${c}`)?.address ?? from.address;
  };

  const startEdit = (c: CellView, text?: string) => {
    const initial = editing?.editStart(sheet.name, c);
    if (initial == null) return false;
    setSelected(c.address);
    setEditor({ address: c.address, text: text ?? initial, error: null });
    return true;
  };

  /**
   * Commit the open editor; true when it closed. Read through a ref: a click on another cell
   * commits, then the editor's blur comes with the same render's state and must not commit again.
   */
  const commitEditor = (): boolean => {
    const ed = editorRef.current;
    if (!ed || !editing) return true;
    const cell = byAddress.get(ed.address);
    const error = cell ? editing.commit(sheet.name, cell, ed.text) : null;
    if (error) {
      setEditor({ ...ed, error });
      return false;
    }
    editorRef.current = null;
    setEditor(null);
    return true;
  };

  const onEditorKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // the editor's keys are its own, never the app's hotkeys
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      editorRef.current = null;
      setEditor(null);
      focusGrid();
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      if (!commitEditor()) return;
      const next = e.key === "Enter" ? step(e.shiftKey ? -1 : 1, 0) : step(0, e.shiftKey ? -1 : 1);
      if (next) setSelected(next);
      focusGrid();
    }
  };

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editor) {
      // the editor lost the focus with a refused value: Esc drops it
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        editorRef.current = null;
        setEditor(null);
      }
      return;
    }
    const move: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
      Enter: [e.shiftKey ? -1 : 1, 0],
      Tab: [0, e.shiftKey ? -1 : 1],
    };
    const mod = e.ctrlKey || e.metaKey;
    if (move[e.key] && !mod && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const next = step(...move[e.key]);
      if (next) setSelected(next);
      return;
    }
    if (!current) return;
    if (e.key === "F2") {
      e.preventDefault();
      e.stopPropagation();
      startEdit(current);
    } else if ((e.key === "Delete" || e.key === "Backspace") && canEdit(current)) {
      e.preventDefault();
      e.stopPropagation();
      startEdit(current, "");
    } else if (mod && e.key.toLowerCase() === "c") {
      e.preventDefault();
      e.stopPropagation();
      const text = current.prefix
        ? `${current.prefix.trim()} ${current.text.trim()}`
        : current.text;
      void navigator.clipboard?.writeText(text.trim());
    } else if (e.key.length === 1 && !mod && !e.altKey && canEdit(current)) {
      // typing over a cell replaces what it holds, as in Excel
      e.preventDefault();
      e.stopPropagation();
      startEdit(current, e.key);
    }
  };

  const head = sheet.rows.slice(0, sheet.frozenRows);
  const body = sheet.rows.slice(sheet.frozenRows);
  const rowHeader = (row: number, height: number) => (
    <th
      style={{ height: px(height), width: px(ROW_HEADER), fontSize: Math.max(9, px(11)) }}
      className={clsx(
        "sticky left-0 z-[1] border-r border-b border-[#d4d4d4] px-1 text-center font-normal",
        current && row >= current.row && row < current.row + current.rowSpan
          ? "bg-[#d3e3d8] text-[#14532d]"
          : "bg-[#f3f3f3] text-[#555]",
      )}
    >
      {row}
    </th>
  );
  const rowsOf = (rows: SheetView["rows"]) =>
    rows.map((r) => (
      <tr key={r.row} style={{ height: px(r.height) }}>
        {rowHeader(r.row, r.height)}
        {r.cells.map((c) => (
          <Cell
            key={c.address}
            cell={c}
            scale={scale}
            selected={current?.address === c.address}
            editable={canEdit(c)}
            editor={editor?.address === c.address ? editor : null}
            onPointerDown={(cell) => {
              if (editor && !commitEditor()) return;
              setSelected(cell.address);
              focusGrid();
            }}
            onDoubleClick={(cell) => startEdit(cell)}
            onEditorChange={(text) => setEditor((ed) => (ed ? { ...ed, text, error: null } : ed))}
            onEditorKey={onEditorKey}
            // a refused value keeps the editor open with its message; Esc drops it
            onEditorBlur={() => void commitEditor()}
          />
        ))}
      </tr>
    ));

  const totalWidth = px(ROW_HEADER) + sheet.columns.reduce((s, w) => s + px(w), 0);
  const editableHere = current ? canEdit(current) : false;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-neutral-950">
      <div className="flex shrink-0 items-center gap-2 border-b border-neutral-800 px-3 py-1.5">
        <span className="w-14 shrink-0 rounded bg-neutral-800 px-1.5 py-0.5 text-center font-mono text-[11px] text-neutral-200">
          {current?.address ?? ""}
        </span>
        <span className="shrink-0 font-serif text-[13px] italic text-neutral-500">fx</span>
        <div
          title={current?.input}
          className="min-w-0 flex-1 truncate rounded bg-neutral-900 px-2 py-0.5 font-mono text-[11px] text-neutral-200 ring-1 ring-neutral-800"
        >
          {editor ? (
            editor.text
          ) : current?.input ? (
            current.input
          ) : (
            <span className="text-neutral-600">Clique numa célula para ver a fórmula</span>
          )}
        </div>
        {editableHere && !editor && (
          <span className="shrink-0 text-[11px] text-sky-400">
            editável: digite, Enter/F2 ou duplo clique
          </span>
        )}
        {selectionExtra}
        <select
          aria-label="Zoom"
          value={String(zoom)}
          onChange={(e) =>
            setZoom(e.target.value === "fit" ? "fit" : (Number(e.target.value) as Zoom))
          }
          className="shrink-0 rounded bg-neutral-800 px-1.5 py-0.5 text-[11px] text-neutral-200 ring-1 ring-neutral-700"
        >
          <option value="fit">Ajustar à largura</option>
          {ZOOMS.map((z) => (
            <option key={z} value={z}>
              {Math.round(z * 100)}%
            </option>
          ))}
        </select>
      </div>
      <div ref={area} className="min-h-0 flex-1 overflow-auto bg-white">
        {/* biome-ignore lint/a11y/useSemanticElements: the ARIA grid pattern: a focusable box that takes the keys (arrows, Enter, F2, typing, Ctrl+C) around the table that draws the sheet */}
        <div
          ref={grid}
          role="grid"
          aria-label={`Planilha: aba ${sheet.name}`}
          tabIndex={0}
          onKeyDown={onGridKey}
          className="w-fit outline-none"
        >
          <table
            className="border-separate bg-white text-black select-none"
            style={{ borderSpacing: 0, tableLayout: "fixed", width: totalWidth }}
          >
            <colgroup>
              <col style={{ width: px(ROW_HEADER) }} />
              {sheet.columns.map((w, i) => (
                <col key={i} style={{ width: px(w) }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-[2] bg-white">
              <tr style={{ height: px(COL_HEADER) }}>
                <th className="sticky left-0 z-[1] border-r border-b border-[#d4d4d4] bg-[#f3f3f3]" />
                {sheet.columns.map((_, i) => (
                  <th
                    key={i}
                    style={{ fontSize: Math.max(9, px(11)) }}
                    className={clsx(
                      "border-r border-b border-[#d4d4d4] font-normal",
                      current && i + 1 >= current.col && i + 1 < current.col + current.colSpan
                        ? "bg-[#d3e3d8] text-[#14532d]"
                        : "bg-[#f3f3f3] text-[#555]",
                    )}
                  >
                    {colLetters(i + 1)}
                  </th>
                ))}
              </tr>
              {rowsOf(head)}
            </thead>
            <tbody>{rowsOf(body)}</tbody>
          </table>
        </div>
      </div>
      <div className="flex shrink-0 items-stretch overflow-x-auto border-t border-neutral-800 bg-neutral-900">
        {sheets.map((s, i) => (
          <button
            key={s.name}
            type="button"
            onClick={() => {
              if (editor && !commitEditor()) return;
              setActive(i);
              setSelected(null);
            }}
            className={clsx(
              "shrink-0 border-r border-neutral-800 px-3 py-1 text-[11px]",
              i === active
                ? "border-b-2 border-b-[#217346] bg-white font-semibold text-[#217346]"
                : "text-neutral-300 hover:bg-neutral-800",
            )}
          >
            {s.name}
          </button>
        ))}
      </div>
    </div>
  );
}
