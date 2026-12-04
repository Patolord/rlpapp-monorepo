import { errorMessage } from "@rlpapp/shared/errors";
import clsx from "clsx";
import { ExternalLink, FileSpreadsheet, FileText, X } from "lucide-react";
import { useEffect, useState } from "react";
import { confirmDialog } from "../lib/dialogs";
import { addWebDocuments } from "../lib/documentUpload";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  type DocumentFormat,
  documentFormat,
  isNote,
  MAX_DOCUMENT_NOTE,
} from "../lib/projectDocuments";
import { readPdfBytes } from "../lib/session";
import type { ProjectDocument, ProjectDocumentKind } from "../lib/types";
import { isWebMode } from "../lib/webHost";
import { pickBrowserFiles } from "../lib/webWorkspace";
import { useStore } from "../store";
import { FilesFolder, matchesFilter } from "./FilesFolder";

/**
 * The Documentos folder of the takeoff's files: the job's documents besides the drawings
 * (memorial descritivo, specification, equipment list, scope) that the AI agent reads before the
 * sheets. Added on the web, where they are stored with the takeoff; listed everywhere. A row
 * opens to say what the document is and to leave the agent a note about it.
 */
export function FilesDocuments({ filter }: { filter: string }) {
  const documents = useStore((s) => s.project.documents);
  const [uploading, setUploading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const files = (documents ?? []).filter((d) => !isNote(d));
  const shown = files.filter((d) => matchesFilter(d.name, filter));
  const canAdd = isWebMode();

  async function add() {
    const picked = await pickBrowserFiles(DOCUMENT_ACCEPT, true);
    if (picked.length === 0) return;
    setUploading(true);
    try {
      await addWebDocuments(picked);
    } finally {
      setUploading(false);
    }
  }

  return (
    <FilesFolder
      label="Documentos"
      count={filter ? shown.length : files.length}
      filtering={!!filter}
      addLabel={
        uploading
          ? "Enviando…"
          : "Adicionar memorial, especificação, lista de equipamentos ou escopo (PDF, XLSX, CSV ou TXT)"
      }
      onAdd={canAdd ? () => void add() : undefined}
      addDisabled={uploading}
      empty={
        canAdd
          ? "Memorial, especificação, lista de equipamentos, escopo: a IA lê antes das plantas."
          : "Adicionados no Takeoff Web."
      }
    >
      {shown.map((d) => (
        <DocumentRow
          key={d.id}
          document={d}
          open={openId === d.id}
          onToggle={() => setOpenId(openId === d.id ? null : d.id)}
        />
      ))}
    </FilesFolder>
  );
}

/** How an opened document is shown: a PDF in the viewer, text as inert text, the rest downloaded. */
const OPEN_TYPES: Record<DocumentFormat | "none", string> = {
  pdf: "application/pdf",
  text: "text/plain;charset=utf-8",
  csv: "text/plain;charset=utf-8",
  xlsx: "application/octet-stream",
  none: "application/octet-stream",
};

function DocumentRow({
  document,
  open,
  onToggle,
}: {
  document: ProjectDocument;
  open: boolean;
  onToggle: () => void;
}) {
  const [note, setNote] = useState(document.note ?? "");
  // an undo or another tab's save changes the note under the field
  useEffect(() => setNote(document.note ?? ""), [document.note]);
  const { updateDocument, removeDocument, setStatus } = useStore.getState();
  const commitNote = () => {
    if (note.trim() !== (document.note ?? "")) updateDocument(document.id, { note });
  };
  const format = documentFormat(document.name, document.contentType);
  const Icon = format === "xlsx" || format === "csv" ? FileSpreadsheet : FileText;

  const openFile = async () => {
    if (!document.path) return;
    // opened before the read, so the browser does not take it for a pop-up
    const tab = window.open("", "_blank");
    try {
      const bytes = await readPdfBytes(document.path);
      // the type comes from the format the app reads, never from the upload's own type: a file
      // sent as text/html would otherwise run in a tab of the app's origin
      const url = URL.createObjectURL(
        new Blob([bytes.slice()], { type: OPEN_TYPES[format ?? "none"] }),
      );
      if (tab) tab.location.href = url;
      else window.open(url, "_blank");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      setStatus(`Não foi possível abrir "${document.name}": ${errorMessage(e, String(e))}`);
    }
  };

  return (
    <li className="flex flex-col">
      <div
        className={clsx(
          "group flex h-7 items-center gap-1 rounded pl-5 pr-1 text-xs",
          open
            ? "bg-neutral-800 text-neutral-100"
            : "text-neutral-300 hover:bg-neutral-800/60 hover:text-neutral-100",
        )}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          title={`${document.name} · ${DOCUMENT_KIND_LABELS[document.kind]}${document.note ? ` · ${document.note}` : ""}`}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <Icon size={14} className="shrink-0 text-sky-400/80" />
          <span className="truncate">{document.name}</span>
        </button>
        {document.path && (
          <button
            type="button"
            onClick={() => void openFile()}
            title="Abrir o arquivo em outra aba"
            aria-label={`Abrir ${document.name}`}
            className="hidden shrink-0 rounded p-0.5 text-neutral-500 hover:text-neutral-100 group-hover:block group-focus-within:block"
          >
            <ExternalLink size={13} />
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            void confirmDialog(`Tirar "${document.name}" dos documentos do takeoff?`).then(
              (ok) => ok && removeDocument(document.id),
            )
          }
          title="Tirar o documento do takeoff"
          aria-label={`Remover ${document.name}`}
          className="hidden shrink-0 rounded p-0.5 text-neutral-500 hover:text-red-400 group-hover:block group-focus-within:block"
        >
          <X size={13} />
        </button>
      </div>
      {open && (
        <div className="mb-1 ml-5 flex flex-col gap-1 border-l border-neutral-800 py-1 pl-2">
          <select
            value={document.kind}
            onChange={(e) =>
              updateDocument(document.id, { kind: e.target.value as ProjectDocumentKind })
            }
            aria-label="Tipo de documento"
            className="rounded border border-neutral-800 bg-neutral-950 px-1 py-0.5 text-[11px] text-neutral-300 focus:border-violet-500/60 focus:outline-none"
          >
            {DOCUMENT_KINDS.map((k) => (
              <option key={k} value={k}>
                {DOCUMENT_KIND_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={note}
            maxLength={MAX_DOCUMENT_NOTE}
            onChange={(e) => setNote(e.target.value)}
            onBlur={commitNote}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            placeholder="Nota para a IA: ex. vale só para o bloco B"
            className="rounded border border-neutral-800 bg-neutral-950 px-1.5 py-1 text-[11px] text-neutral-200 placeholder:text-neutral-600 focus:border-violet-500/60 focus:outline-none"
          />
        </div>
      )}
    </li>
  );
}
