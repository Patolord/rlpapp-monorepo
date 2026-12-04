import clsx from "clsx";
import { ArrowRightLeft, FileSpreadsheet, FileText, Plus, X } from "lucide-react";
import { type Dispatch, type SetStateAction, useState } from "react";
import { pickPdfs } from "../lib/files";
import { DOCUMENT_ACCEPT, documentFormat, fileFolder } from "../lib/projectDocuments";
import { basename } from "../lib/session";
import { pickBrowserFiles } from "../lib/webWorkspace";
import { useStore } from "../store";
import { Button } from "./ui";

/** A file chosen for a new takeoff on the web, and the folder it goes to. */
export interface ChosenFile {
  file: File;
  folder: "drawing" | "document";
}

const folderOf = (file: File) => fileFolder(file.name, file.type || undefined);

/**
 * Sort files chosen or dropped for a new takeoff into its folders (see `fileFolder`), skipping
 * the ones already chosen and the ones the app cannot read.
 */
function chooseFiles(prev: readonly ChosenFile[], files: readonly File[]): ChosenFile[] {
  const next = [...prev];
  for (const file of files) {
    if (next.some((c) => c.file.name === file.name && c.file.size === file.size)) continue;
    const folder = folderOf(file);
    if (folder) next.push({ file, folder });
  }
  return next;
}

/**
 * The files of a new takeoff as the folder it will be: the Plantas, which are marked, and the
 * Documentos (memorial, specification, equipment list), which the AI agent reads. A PDF goes to
 * Plantas unless its name says it is a document, and can be moved to the other folder. Files can
 * be dropped here. On the desktop app only plantas are chosen (`paths`).
 */
export function NewProjectFiles({
  webMode,
  chosen,
  setChosen,
  paths,
  setPaths,
}: {
  webMode: boolean;
  chosen: ChosenFile[];
  setChosen: Dispatch<SetStateAction<ChosenFile[]>>;
  paths: string[];
  setPaths: Dispatch<SetStateAction<string[]>>;
}) {
  const [over, setOver] = useState(false);
  // Every change is made on the current lists (functional updates): a picker resolves late,
  // and the lists it saw when it opened may have changed meanwhile.
  const pick = async () => {
    if (webMode) {
      // a cancelled picker comes back empty
      const picked = await pickBrowserFiles(DOCUMENT_ACCEPT, true);
      if (picked.length > 0) add(picked);
      return;
    }
    const picked = await pickPdfs("Plantas do takeoff");
    if (picked.length > 0) setPaths((prev) => [...new Set([...prev, ...picked])]);
  };
  const drawings = webMode ? chosen.filter((c) => c.folder === "drawing") : [];
  const documents = webMode ? chosen.filter((c) => c.folder === "document") : [];

  const add = (files: readonly File[]) => {
    setChosen((prev) => chooseFiles(prev, files));
    if (files.some((f) => !folderOf(f))) {
      useStore
        .getState()
        .setStatus("O takeoff aceita PDF, XLSX, CSV e TXT: os outros arquivos ficaram de fora.");
    }
  };
  const move = (c: ChosenFile) =>
    setChosen((prev) =>
      prev.map((x) =>
        x === c ? { ...x, folder: x.folder === "drawing" ? "document" : "drawing" } : x,
      ),
    );
  const remove = (c: ChosenFile) => setChosen((prev) => prev.filter((x) => x !== c));

  const row = (c: ChosenFile) => {
    const format = documentFormat(c.file.name, c.file.type || undefined);
    const Icon = format === "xlsx" || format === "csv" ? FileSpreadsheet : FileText;
    const toDrawing = c.folder === "document";
    return (
      <li
        key={`${c.file.name}-${c.file.size}`}
        className="flex items-center gap-1.5 py-0.5 pl-5 pr-1"
      >
        <Icon
          size={14}
          className={clsx("shrink-0", toDrawing ? "text-sky-400/80" : "text-neutral-500")}
        />
        <span className="min-w-0 flex-1 truncate text-neutral-200">{c.file.name}</span>
        {(format === "pdf" || !toDrawing) && (
          <button
            type="button"
            onClick={() => move(c)}
            title={
              toDrawing ? "Mover para Plantas" : "Mover para Documentos (a IA lê, não se marca)"
            }
            aria-label={`Mover ${c.file.name} para ${toDrawing ? "Plantas" : "Documentos"}`}
            className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-100"
          >
            <ArrowRightLeft size={13} />
          </button>
        )}
        <button
          type="button"
          aria-label={`Tirar ${c.file.name}`}
          onClick={() => remove(c)}
          className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-100"
        >
          <X size={13} />
        </button>
      </li>
    );
  };

  const folder = (label: string, count: number, hint: string, rows: React.ReactNode) => (
    <div>
      <div className="flex items-center gap-1 px-1 py-0.5 text-[11px] font-medium uppercase tracking-wider text-neutral-400">
        {label}
        <span className="font-mono text-[10px] font-normal text-neutral-500">{count}</span>
      </div>
      {count === 0 ? (
        <p className="pb-1 pl-5 text-[11px] text-neutral-500">{hint}</p>
      ) : (
        <ul>{rows}</ul>
      )}
    </div>
  );

  return (
    <div>
      <div className="mb-1 flex items-center">
        <span>Arquivos do takeoff</span>
        <Button onClick={() => void pick()} className="ml-auto h-7 gap-1 px-2 text-xs">
          <Plus size={14} /> {webMode ? "Adicionar arquivos…" : "Escolher plantas…"}
        </Button>
      </div>
      <div
        onDragOver={(e) => {
          if (!webMode || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          if (!webMode) return;
          // the window's own drop would add the files to the takeoff open behind the dialog
          e.preventDefault();
          e.stopPropagation();
          setOver(false);
          add(Array.from(e.dataTransfer.files));
        }}
        className={clsx(
          "max-h-56 overflow-y-auto rounded border p-1",
          over ? "border-orange-400 bg-orange-400/5" : "border-neutral-800",
        )}
      >
        {webMode ? (
          <>
            {folder(
              "Plantas",
              drawings.length,
              "Os PDFs dos desenhos. Arraste os arquivos para cá.",
              drawings.map(row),
            )}
            {folder(
              "Documentos",
              documents.length,
              "Memorial, especificação, lista de equipamentos, escopo: a IA lê.",
              documents.map(row),
            )}
          </>
        ) : (
          folder(
            "Plantas",
            paths.length,
            "Os PDFs dos desenhos.",
            paths.map((p) => (
              <li key={p} className="flex items-center gap-1.5 py-0.5 pl-5 pr-1" title={p}>
                <FileText size={14} className="shrink-0 text-neutral-500" />
                <span className="min-w-0 flex-1 truncate text-neutral-200">{basename(p)}</span>
                <button
                  type="button"
                  aria-label={`Tirar ${basename(p)}`}
                  onClick={() => setPaths((prev) => prev.filter((x) => x !== p))}
                  className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-100"
                >
                  <X size={13} />
                </button>
              </li>
            )),
          )
        )}
      </div>
    </div>
  );
}
