import clsx from "clsx";
import { FileSpreadsheet, FolderOpen, PanelLeftClose, Search, X } from "lucide-react";
import { useState } from "react";
import { mod } from "../lib/platform";
import { foldName } from "../lib/text";
import { useStore } from "../store";
import { FilesDocuments } from "./FilesDocuments";
import { FilesDrawings } from "./FilesDrawings";
import { FilesNotes } from "./FilesNotes";

/** How many files before the filter field shows up. */
const FILTER_FROM = 6;

/**
 * The takeoff as a folder, on the left: the Planilha (the budget workbook page), the plantas,
 * the job's other documents and the user's notes, as a simple tree. The plantas are worked on in
 * the viewer; the documents and notes are what the AI agent reads besides them. Folded to a
 * narrow rail with Ctrl+Shift+B.
 */
export function FilesPanel() {
  const open = useStore((s) => s.filesOpen);
  const drawingCount = useStore((s) => s.project.drawings.length);
  const documentCount = useStore((s) => s.project.documents?.length ?? 0);
  const hasItems = useStore((s) => s.project.items.length > 0);
  const onSheet = useStore((s) => s.workspace === "sheet");
  const { setFilesOpen, setWorkspace } = useStore.getState();
  const [filter, setFilter] = useState("");
  // a takeoff by estimate alone has no plantas but still a budget to see
  const hasSheet = drawingCount > 0 || hasItems;
  const toggleHint = mod("Shift+B");

  const rail = !open && (
    <div className="flex w-9 shrink-0 flex-col items-center gap-1 border-r border-neutral-800 bg-neutral-900 py-2">
      <button
        type="button"
        onClick={() => setFilesOpen(true)}
        title={`Mostrar os arquivos do takeoff (${toggleHint})`}
        aria-label="Mostrar os arquivos do takeoff"
        className="rounded p-1.5 text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
      >
        <FolderOpen size={16} />
      </button>
      {hasSheet && (
        <button
          type="button"
          onClick={() => setWorkspace(onSheet ? "drawings" : "sheet")}
          title={`Planilha orçamentária (${mod("E")})`}
          aria-label="Planilha orçamentária"
          className={clsx(
            "rounded p-1.5 hover:bg-neutral-800",
            onSheet ? "text-[#2f9e5f]" : "text-neutral-400 hover:text-neutral-100",
          )}
        >
          <FileSpreadsheet size={16} />
        </button>
      )}
    </div>
  );

  const folded = foldName(filter.trim());
  const showFilter = drawingCount + documentCount >= FILTER_FROM || !!filter;

  // folded, the tree stays mounted but hidden: a note being written, the filter and the open
  // rows are where they were when it unfolds
  return (
    <>
      {rail}
      <nav
        aria-label="Arquivos do takeoff"
        className={clsx(
          "w-60 shrink-0 flex-col border-r border-neutral-800 bg-neutral-900",
          open ? "flex" : "hidden",
        )}
      >
        <div className="flex h-9 shrink-0 items-center gap-1 border-b border-neutral-800 pl-3 pr-1">
          <span className="flex-1 text-xs font-medium text-neutral-200">Arquivos</span>
          <button
            type="button"
            onClick={() => setFilesOpen(false)}
            title={`Recolher (${toggleHint})`}
            aria-label="Recolher os arquivos do takeoff"
            className="rounded p-1 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <PanelLeftClose size={15} />
          </button>
        </div>
        {showFilter && (
          <div className="relative shrink-0 px-2 pt-2">
            <Search
              size={13}
              className="pointer-events-none absolute left-4 top-[15px] text-neutral-500"
            />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFilter("");
              }}
              placeholder="Filtrar arquivos"
              aria-label="Filtrar arquivos"
              className="h-7 w-full rounded border border-neutral-800 bg-neutral-950 pl-7 pr-6 text-xs text-neutral-200 placeholder:text-neutral-600 focus:border-orange-400/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                aria-label="Limpar o filtro"
                className="absolute right-3 top-[13px] rounded p-0.5 text-neutral-500 hover:text-neutral-100"
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-1 py-2">
          {hasSheet && !folded && (
            <button
              type="button"
              onClick={() => setWorkspace("sheet")}
              aria-current={onSheet ? "page" : undefined}
              title={`Planilha orçamentária: conferir, editar descrições, preços e BDI, e exportar o .xlsx (${mod("E")})`}
              className={clsx(
                "mb-1 flex h-7 w-full items-center gap-1.5 rounded px-2 text-left text-xs",
                onSheet
                  ? "bg-neutral-800 font-medium text-neutral-100"
                  : "text-neutral-300 hover:bg-neutral-800/60 hover:text-neutral-100",
              )}
            >
              <FileSpreadsheet
                size={14}
                className={onSheet ? "text-[#2f9e5f]" : "text-neutral-500"}
              />
              Planilha orçamentária
            </button>
          )}
          <FilesDrawings filter={folded} />
          <FilesDocuments filter={folded} />
          <FilesNotes filter={folded} />
        </div>
      </nav>
    </>
  );
}
