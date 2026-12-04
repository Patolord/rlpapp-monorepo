import clsx from "clsx";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { colLetters } from "../lib/xlsxPreview/formula";
import type { CellView, Edge, SheetView } from "../lib/xlsxPreview/sheetView";

/** Width of the row-number column and height of the column-letter row, at 100%. */
const ROW_HEADER = 40;
const COL_HEADER = 20;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5] as const;
type Zoom = "fit" | (typeof ZOOMS)[number];

const edgeCss = (e: Edge | null, scale: number) =>
  e ? `${Math.max(1, Math.round(e.width * scale))}px ${e.style} ${e.color}` : undefined;

function Cell({
  cell,
  scale,
  selected,
  onSelect,
}: {
  cell: CellView;
  scale: number;
  selected: boolean;
  onSelect: (c: CellView) => void;
}) {
  const td: CSSProperties = {
    padding: 0,
    background: cell.fill,
    borderRight: edgeCss(cell.right, scale),
    borderBottom: edgeCss(cell.bottom, scale),
    borderTop: edgeCss(cell.top, scale),
    borderLeft: edgeCss(cell.left, scale),
    verticalAlign: cell.vAlign,
    outline: selected ? "2px solid #217346" : undefined,
    outlineOffset: -2,
    overflow: cell.spill ? "visible" : "hidden",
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
      colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
      rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
      style={td}
      onMouseDown={() => onSelect(cell)}
    >
      {cell.prefix ? (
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

function SheetGrid({
  sheet,
  scale,
  selected,
  onSelect,
}: {
  sheet: SheetView;
  scale: number;
  selected: string | null;
  onSelect: (c: CellView) => void;
}) {
  const px = (v: number) => Math.round(v * scale);
  const head = sheet.rows.slice(0, sheet.frozenRows);
  const body = sheet.rows.slice(sheet.frozenRows);
  const rowHeader = (row: number, height: number) => (
    <th
      style={{ height: px(height), width: px(ROW_HEADER), fontSize: Math.max(9, px(11)) }}
      className="sticky left-0 z-[1] border-r border-b border-[#d4d4d4] bg-[#f3f3f3] px-1 text-center font-normal text-[#555]"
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
            selected={selected === c.address}
            onSelect={onSelect}
          />
        ))}
      </tr>
    ));

  const totalWidth = px(ROW_HEADER) + sheet.columns.reduce((s, w) => s + px(w), 0);
  return (
    <table
      className="border-separate bg-white text-black"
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
              className="border-r border-b border-[#d4d4d4] bg-[#f3f3f3] font-normal text-[#555]"
            >
              {colLetters(i + 1)}
            </th>
          ))}
        </tr>
        {rowsOf(head)}
      </thead>
      <tbody>{rowsOf(body)}</tbody>
    </table>
  );
}

/**
 * The workbook as Excel will show it, before it is exported: the formula bar of the selected
 * cell, the sheet with its frozen header rows, and the tabs at the bottom. Read-only; what it
 * draws comes from `lib/xlsxPreview/sheetView.ts`.
 */
export function XlsxPreview({ sheets }: { sheets: SheetView[] }) {
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [selected, setSelected] = useState<CellView | null>(null);
  const [areaWidth, setAreaWidth] = useState(0);
  const area = useRef<HTMLDivElement>(null);

  const sheet = sheets[Math.min(active, sheets.length - 1)];

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAreaWidth(el.clientWidth));
    ro.observe(el);
    setAreaWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // a different workbook (options changed) keeps the tab by name, and the selection by address
  const names = sheets.map((s) => s.name).join("\n");
  const activeName = useRef(sheet?.name);
  activeName.current = sheet?.name;
  useEffect(() => {
    const i = names.split("\n").indexOf(activeName.current ?? "");
    setActive(i === -1 ? 0 : i);
  }, [names]);

  if (!sheet) return null;

  const natural = ROW_HEADER + sheet.columns.reduce((s, w) => s + w, 0);
  const fitScale = areaWidth > 0 ? Math.min(1.5, Math.max(0.3, (areaWidth - 2) / natural)) : 1;
  const scale = zoom === "fit" ? fitScale : zoom;
  const current = selected
    ? (sheet.rows
        .find((r) => r.row === selected.row)
        ?.cells.find((c) => c.address === selected.address) ?? null)
    : null;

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
          {current?.input || (
            <span className="text-neutral-600">Clique numa célula para ver a fórmula</span>
          )}
        </div>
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
        <SheetGrid
          sheet={sheet}
          scale={scale}
          selected={current?.address ?? null}
          onSelect={setSelected}
        />
      </div>
      <div className="flex shrink-0 items-stretch overflow-x-auto border-t border-neutral-800 bg-neutral-900">
        {sheets.map((s, i) => (
          <button
            key={s.name}
            type="button"
            onClick={() => {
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
