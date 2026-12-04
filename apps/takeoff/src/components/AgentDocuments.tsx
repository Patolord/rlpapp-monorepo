import { errorMessage } from "@rlpapp/shared/errors";
import { FileText, Paperclip, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  documentFormat,
  MAX_DOCUMENT_NOTE,
} from "../lib/projectDocuments";
import type { ProjectDocument, ProjectDocumentKind } from "../lib/types";
import { isWebMode } from "../lib/webHost";
import { pickBrowserFiles, saveWebWorkspace, uploadWebDocumentFiles } from "../lib/webWorkspace";
import { useStore } from "../store";

/**
 * The job's documents besides the drawings (memorial descritivo, specification, equipment
 * list, scope), filed on the takeoff for the AI agent to read before the sheets. Added on the
 * web, where they are stored with the takeoff; listed everywhere.
 */
export function AgentDocuments({ disabled }: { disabled: boolean }) {
  const documents = useStore((s) => s.project.documents);
  const [uploading, setUploading] = useState(false);
  const canAdd = isWebMode();
  const list = documents ?? [];

  async function add() {
    const files = await pickBrowserFiles(DOCUMENT_ACCEPT, true);
    if (files.length === 0) return;
    const { setStatus } = useStore.getState();
    const readable = files.filter((f) => documentFormat(f.name, f.type || undefined));
    if (readable.length < files.length) {
      setStatus("A IA lê PDF, XLSX, CSV e TXT: os outros arquivos ficaram de fora.");
    }
    if (readable.length === 0) return;
    setUploading(true);
    setStatus(
      readable.length === 1
        ? `Enviando ${readable[0].name}…`
        : `Enviando ${readable.length} documentos…`,
    );
    try {
      const uploaded = await uploadWebDocumentFiles(readable);
      useStore.getState().addDocuments(uploaded);
      await saveWebWorkspace({ silent: true });
      setStatus(
        uploaded.length === 1
          ? "Documento adicionado."
          : `${uploaded.length} documentos adicionados.`,
      );
    } catch (e) {
      setStatus(`Não foi possível enviar o documento: ${errorMessage(e, String(e))}`);
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium uppercase tracking-wider text-neutral-500">
          Documentos do projeto
        </span>
        {canAdd && (
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => void add()}
            title="Memorial descritivo, especificação, lista de equipamentos ou escopo (PDF, XLSX, CSV ou TXT)"
            className="flex select-none items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-violet-300 hover:bg-neutral-800 hover:text-violet-200 disabled:opacity-40"
          >
            <Paperclip size={11} />
            {uploading ? "Enviando…" : "Adicionar"}
          </button>
        )}
      </div>
      {list.length === 0 ? (
        <p className="text-[11px] leading-snug text-neutral-500">
          Memorial descritivo, especificação, lista de equipamentos ou escopo: a IA lê antes das
          plantas.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {list.map((d) => (
            <DocumentRow key={d.id} document={d} disabled={disabled} />
          ))}
        </ul>
      )}
    </div>
  );
}

function DocumentRow({ document, disabled }: { document: ProjectDocument; disabled: boolean }) {
  const [note, setNote] = useState(document.note ?? "");
  // an undo or another tab's save changes the note under the field
  useEffect(() => setNote(document.note ?? ""), [document.note]);
  const { updateDocument, removeDocument } = useStore.getState();
  const commitNote = () => {
    if (note.trim() !== (document.note ?? "")) updateDocument(document.id, { note });
  };

  return (
    <li className="flex flex-col gap-1 rounded border border-neutral-800 bg-neutral-900 px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <FileText size={12} className="shrink-0 text-neutral-500" />
        <span className="min-w-0 flex-1 truncate text-xs text-neutral-200" title={document.name}>
          {document.name}
        </span>
        <select
          value={document.kind}
          disabled={disabled}
          onChange={(e) =>
            updateDocument(document.id, { kind: e.target.value as ProjectDocumentKind })
          }
          aria-label="Tipo de documento"
          className="max-w-[9rem] shrink-0 rounded border border-neutral-800 bg-neutral-950 px-1 py-0.5 text-[11px] text-neutral-300 focus:border-violet-500/60 focus:outline-none"
        >
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {DOCUMENT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={disabled}
          onClick={() => removeDocument(document.id)}
          title="Tirar o documento do levantamento"
          aria-label={`Remover ${document.name}`}
          className="shrink-0 rounded p-0.5 text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200 disabled:opacity-40"
        >
          <X size={12} />
        </button>
      </div>
      <input
        type="text"
        value={note}
        disabled={disabled}
        maxLength={MAX_DOCUMENT_NOTE}
        onChange={(e) => setNote(e.target.value)}
        onBlur={commitNote}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        placeholder="Nota para a IA (opcional): ex. vale só para o bloco B"
        className="rounded border border-neutral-800 bg-neutral-950 px-1.5 py-1 text-[11px] text-neutral-200 placeholder:text-neutral-600 focus:border-violet-500/60 focus:outline-none"
      />
    </li>
  );
}
