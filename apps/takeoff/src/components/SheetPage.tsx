import { errorMessage } from "@rlpapp/shared/errors";
import clsx from "clsx";
import { Crosshair, FileSpreadsheet } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { resolveDiscipline } from "../lib/discipline";
import { exportXlsx, switchDrawing } from "../lib/files";
import { mod } from "../lib/platform";
import { formatMoney } from "../lib/units";
import { type BudgetLinks, createBudgetWorkbook } from "../lib/xlsxBudgetWriter";
import {
  buildSheetExport,
  defaultXlsxOptions,
  type XlsxExportOptions,
  xlsxTabs,
} from "../lib/xlsxExport";
import {
  type CellRole,
  cellRole,
  editorText,
  isEditable,
  typedEdit,
} from "../lib/xlsxPreview/sheetEdit";
import { type SheetView, workbookView } from "../lib/xlsxPreview/sheetView";
import { useStore } from "../store";
import { readPref, writePref } from "../store/shared";
import { AiPendingNotice } from "./AiReviewBar";
import { Spreadsheet, type SpreadsheetEditing } from "./Spreadsheet";
import { Button } from "./ui";

/** The switches remembered between visits (the tabs are chosen anew each time). */
type Remembered = Pick<XlsxExportOptions, "resumo" | "hideEmpty" | "prices">;
const PREF = "xlsxOptions";

function Check({
  checked,
  onChange,
  hint,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  hint: string;
  children: ReactNode;
}) {
  return (
    <label
      title={hint}
      className="flex cursor-pointer items-center gap-1.5 text-[11px] whitespace-nowrap text-neutral-300"
    >
      <input
        type="checkbox"
        className="accent-orange-500"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}

/**
 * The Planilha page: the budget workbook as the main view, instead of the drawings. It is the
 * workbook the export writes (`createBudgetWorkbook`), drawn by `Spreadsheet` and drawn again
 * whenever the takeoff changes. Its cells are a way to edit the takeoff: an item's description
 * and unit prices, and each tab's BDI (`lib/xlsxPreview/sheetEdit.ts`); a cell of an item line
 * leads to its markings on the drawings. The toolbar chooses what the workbook holds (tabs,
 * sections, Resumo, zero lines, prices) and exports it; Ctrl+E exports from here.
 */
export function SheetPage() {
  const project = useStore((s) => s.project);
  const { updateItem, setDiscipline, setWorkspace } = useStore.getState();
  const tabs = useMemo(() => xlsxTabs(project), [project]);
  // the tabs left out, so a discipline that appears while the page is open comes in ticked
  const [left, setLeft] = useState<Set<string>>(() => new Set());
  const [options, setOptions] = useState<XlsxExportOptions>(() => ({
    ...defaultXlsxOptions(project),
    ...readPref<Partial<Remembered>>(PREF, {}),
  }));
  const [busy, setBusy] = useState(false);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);

  const selected = tabs.filter((t) => !left.has(t.system));
  const total = selected.reduce((s, t) => s + t.proposal, 0);
  const money = (v: number) => formatMoney(v, project.currency);
  const set = (patch: Partial<XlsxExportOptions>) =>
    setOptions((o) => {
      const next = { ...o, ...patch };
      const { resumo, hideEmpty, prices } = next;
      writePref(PREF, { resumo, hideEmpty, prices } satisfies Remembered);
      return next;
    });
  const toggleTab = (system: string) =>
    setLeft((c) => {
      const next = new Set(c);
      if (next.has(system)) next.delete(system);
      else next.add(system);
      return next;
    });

  const exportOptions: XlsxExportOptions = {
    ...options,
    systems: selected.length === tabs.length ? null : selected.map((t) => t.system),
  };
  // the chosen tabs as one string, so the workbook is rebuilt only when the choice changes
  const systemsKey = exportOptions.systems?.join("\n") ?? null;
  const book = useMemo(():
    | { sheets: SheetView[]; links: BudgetLinks }
    | { error: string }
    | null => {
    if (systemsKey === "" || tabs.length === 0) return null;
    try {
      const links: BudgetLinks = { sheets: new Map() };
      const sheet = buildSheetExport(project, {
        ...options,
        systems: systemsKey === null ? null : systemsKey.split("\n"),
      });
      return { sheets: workbookView(createBudgetWorkbook(sheet, links)), links };
    } catch (e) {
      return { error: errorMessage(e, String(e)) };
    }
  }, [project, options, systemsKey, tabs.length]);

  const run = async () => {
    if (busy || selected.length === 0) return;
    setBusy(true);
    try {
      await exportXlsx(exportOptions);
    } finally {
      setBusy(false);
    }
  };
  const runRef = useRef(run);
  runRef.current = run;
  // Ctrl+E exports from here (elsewhere it opens this page): caught before the app's hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        e.stopPropagation();
        void runRef.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const links = book && "links" in book ? book.links : null;
  const roleOf = (sheet: string, row: number, col: number): CellRole | null =>
    links ? cellRole(links, sheet, row, col, { prices: options.prices }) : null;

  const editing: SpreadsheetEditing = {
    editStart: (sheet, cell) => {
      const role = roleOf(sheet, cell.row, cell.col);
      return isEditable(role) ? editorText(role, cell.input) : null;
    },
    commit: (sheet, cell, text) => {
      const role = roleOf(sheet, cell.row, cell.col);
      if (!isEditable(role)) return null;
      const edit = typedEdit(role, text);
      if (edit.kind === "error") return edit.message;
      // an edit that changes nothing leaves no step to undo
      const now = useStore.getState().project;
      if (edit.kind === "item") {
        const item = now.items.find((i) => i.id === edit.itemId);
        const changed =
          item && Object.entries(edit.patch).some(([k, v]) => item[k as keyof typeof item] !== v);
        if (changed) updateItem(edit.itemId, edit.patch);
      } else if (resolveDiscipline(now, edit.system).bdi !== edit.patch.bdi) {
        setDiscipline(edit.system, edit.patch);
      }
      return null;
    },
  };

  const onSelect = (sheet: string, cell: { row: number; col: number } | null) => {
    const role = cell ? roleOf(sheet, cell.row, cell.col) : null;
    setSelectedItem(role && "itemId" in role ? role.itemId : null);
  };

  /** Leave for the drawings, on the item's first marking, with its markings there selected. */
  const showOnDrawings = async (itemId: string) => {
    const s = useStore.getState();
    const marks = s.project.measurements.filter((m) => m.itemId === itemId);
    s.setActiveItem(itemId);
    setWorkspace("drawings");
    const first = marks[0];
    if (!first) return;
    if (first.drawingId !== s.project.activeDrawingId) await switchDrawing(first.drawingId);
    const now = useStore.getState();
    now.setPage(first.page);
    now.setSelection(
      marks
        .filter((m) => m.drawingId === first.drawingId && m.page === first.page)
        .map((m) => m.id),
    );
  };

  const item = selectedItem ? project.items.find((i) => i.id === selectedItem) : null;
  const itemMarks = item ? project.measurements.filter((m) => m.itemId === item.id).length : 0;
  const selectionExtra = item ? (
    <button
      type="button"
      onClick={() => void showOnDrawings(item.id)}
      disabled={itemMarks === 0}
      title={
        itemMarks === 0
          ? "Este item não tem marcações nas plantas"
          : `Mostrar as ${itemMarks} marcações de "${item.name}" nas plantas`
      }
      className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-orange-300 ring-1 ring-orange-400/40 hover:bg-orange-500/10 disabled:cursor-default disabled:opacity-40"
    >
      <Crosshair size={12} /> Ver nas plantas
    </button>
  ) : null;

  const sectionsLocked = project.locations.length === 0;
  return (
    <div className="absolute inset-0 z-[35] flex flex-col bg-neutral-900 text-xs">
      <AiPendingNotice className="border-b border-neutral-800 px-4 py-2" />
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-800 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-400">
            Abas
          </span>
          {tabs.length === 0 && <span className="text-neutral-500">nada medido ainda</span>}
          {tabs.map((t) => {
            const on = !left.has(t.system);
            return (
              <button
                key={t.system}
                type="button"
                aria-pressed={on}
                onClick={() => toggleTab(t.system)}
                title={`${t.rows} ${t.rows === 1 ? "item" : "itens"} · ${money(t.proposal)}${on ? " · clique para deixar fora da planilha" : " · fora da planilha: clique para incluir"}`}
                className={clsx(
                  "rounded px-2 py-0.5 text-[11px] font-semibold uppercase ring-1",
                  on
                    ? "bg-orange-500/15 text-neutral-100 ring-orange-400/50"
                    : "text-neutral-500 line-through ring-neutral-700 hover:text-neutral-300",
                )}
              >
                {t.system}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-neutral-400">Seções</span>
          <div className="inline-flex overflow-hidden rounded ring-1 ring-neutral-700">
            {(
              [
                ["local", "por local"],
                ["grupo", "por grupo"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                aria-pressed={options.sectionsBy === v}
                disabled={v === "local" && sectionsLocked}
                title={v === "local" && sectionsLocked ? "Sem locais no takeoff" : undefined}
                onClick={() => set({ sectionsBy: v })}
                className={clsx(
                  "px-2 py-0.5 text-[11px] disabled:cursor-default disabled:opacity-40",
                  options.sectionsBy === v
                    ? "bg-orange-500 text-neutral-950"
                    : "text-neutral-300 hover:bg-neutral-800",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Check
            checked={options.resumo}
            onChange={(resumo) => set({ resumo })}
            hint="Aba Resumo na frente: uma linha por disciplina, com o BDI de cada aba."
          >
            Resumo
          </Check>
          <Check
            checked={options.hideEmpty}
            onChange={(hideEmpty) => set({ hideEmpty })}
            hint="Por grupo, itens com quantidade zero ficam na aba para preencher à mão; marque para omiti-los."
          >
            Omitir sem quantidade
          </Check>
          <Check
            checked={!options.prices}
            onChange={(on) => set({ prices: !on })}
            hint="Preços em branco: lista de quantidades para pedir cotação."
          >
            Só quantidades
          </Check>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-neutral-400">
            {selected.length === 0
              ? "Marque ao menos uma aba"
              : `${selected.length} ${selected.length === 1 ? "aba" : "abas"}${options.resumo ? " + Resumo" : ""}${options.prices ? ` · ${money(total)}` : ""}`}
          </span>
          <Button
            variant="primary"
            onClick={() => void run()}
            disabled={busy || selected.length === 0}
            title={`${mod("E")}: exporta esta planilha (.xlsx)`}
          >
            <FileSpreadsheet size={15} />
            {busy ? "Exportando…" : "Exportar .xlsx"}
          </Button>
        </div>
      </div>
      {book === null ? (
        <p className="flex flex-1 items-center justify-center text-neutral-500">
          {tabs.length === 0
            ? "Nada medido ainda: as abas aparecem conforme os itens ganham quantidade."
            : "Marque ao menos uma aba para ver a planilha."}
        </p>
      ) : "error" in book ? (
        <p className="flex flex-1 items-center justify-center px-6 text-center text-red-400">
          Não foi possível montar a planilha: {book.error}
        </p>
      ) : (
        <Spreadsheet
          sheets={book.sheets}
          editing={editing}
          onSelect={onSelect}
          selectionExtra={selectionExtra}
        />
      )}
    </div>
  );
}
