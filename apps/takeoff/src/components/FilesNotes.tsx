import clsx from "clsx";
import { StickyNote, X } from "lucide-react";
import { useEffect, useState } from "react";
import { confirmDialog } from "../lib/dialogs";
import { isNote, MAX_NOTE_TEXT, MAX_NOTE_TITLE } from "../lib/projectDocuments";
import type { ProjectDocument } from "../lib/types";
import { useStore } from "../store";
import { FilesFolder, matchesFilter } from "./FilesFolder";

/**
 * The Notas folder of the takeoff's files: what the user knows about the job and the drawings do
 * not say ("o cliente fornece as condensadoras", "só bloco B"), written here for the AI agent,
 * which is told them at the start of every phase of a pass. A note is a document without a file
 * (`kind: "nota"`), so read_document reads it too.
 */
export function FilesNotes({ filter }: { filter: string }) {
  const documents = useStore((s) => s.project.documents);
  const [openId, setOpenId] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const notes = (documents ?? []).filter(isNote);
  const shown = notes.filter((d) => matchesFilter(`${d.name}\n${d.text ?? ""}`, filter));

  return (
    <FilesFolder
      label="Notas"
      count={filter ? shown.length : notes.length}
      filtering={!!filter}
      addLabel="Escrever uma nota para a IA"
      onAdd={() => {
        setOpenId(null);
        setDrafting(true);
      }}
      empty={drafting ? undefined : "O que você sabe da obra e as plantas não dizem: a IA lê."}
    >
      {drafting && (
        <li>
          <NoteEditor
            onDone={(note) => {
              setDrafting(false);
              if (note) useStore.getState().addNote(note);
            }}
          />
        </li>
      )}
      {shown.map((d) => (
        <NoteRow
          key={d.id}
          note={d}
          open={openId === d.id}
          onToggle={() => setOpenId(openId === d.id ? null : d.id)}
        />
      ))}
    </FilesFolder>
  );
}

function NoteRow({
  note,
  open,
  onToggle,
}: {
  note: ProjectDocument;
  open: boolean;
  onToggle: () => void;
}) {
  const { updateDocument, removeDocument } = useStore.getState();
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
          title={note.text}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <StickyNote size={14} className="shrink-0 text-amber-300/80" />
          <span className="truncate">{note.name}</span>
        </button>
        <button
          type="button"
          onClick={() =>
            void confirmDialog(`Apagar a nota "${note.name}"?`).then(
              (ok) => ok && removeDocument(note.id),
            )
          }
          title="Apagar a nota"
          aria-label={`Apagar a nota ${note.name}`}
          className="hidden shrink-0 rounded p-0.5 text-neutral-500 hover:text-red-400 group-hover:block group-focus-within:block"
        >
          <X size={13} />
        </button>
      </div>
      {open && (
        <NoteEditor
          note={note}
          onDone={(edited) => {
            if (edited) updateDocument(note.id, { name: edited.title, text: edited.text });
          }}
        />
      )}
    </li>
  );
}

/**
 * Title and text of a note. A new one is filed with "Salvar" (or dropped with "Cancelar");
 * an existing one saves as the fields lose focus.
 */
function NoteEditor({
  note,
  onDone,
}: {
  note?: ProjectDocument;
  onDone: (note: { title: string; text: string } | null) => void;
}) {
  const [title, setTitle] = useState(note?.name ?? "");
  const [text, setText] = useState(note?.text ?? "");
  // an undo or another tab's save changes the note under the fields
  useEffect(() => {
    if (!note) return;
    setTitle(note.name);
    setText(note.text ?? "");
  }, [note]);
  const isNew = !note;
  const commit = () => {
    if (isNew) return;
    if (title.trim() !== note.name || text.trim() !== (note.text ?? "")) onDone({ title, text });
  };

  return (
    <div className="mb-1 ml-5 flex flex-col gap-1 border-l border-neutral-800 py-1 pl-2">
      <input
        type="text"
        value={title}
        maxLength={MAX_NOTE_TITLE}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commit}
        placeholder="Título (opcional)"
        className="rounded border border-neutral-800 bg-neutral-950 px-1.5 py-1 text-[11px] text-neutral-200 placeholder:text-neutral-600 focus:border-violet-500/60 focus:outline-none"
      />
      <textarea
        value={text}
        // a new note starts at its text: the title is optional
        autoFocus={isNew}
        maxLength={MAX_NOTE_TEXT}
        rows={4}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        placeholder="Ex.: o cliente fornece as condensadoras; a exaustão dos banheiros fica fora do escopo"
        className="min-h-[4.5rem] resize-y rounded border border-neutral-800 bg-neutral-950 px-1.5 py-1 text-[11px] leading-snug text-neutral-200 placeholder:text-neutral-600 focus:border-violet-500/60 focus:outline-none"
      />
      {isNew && (
        <div className="flex justify-end gap-1">
          <button
            type="button"
            onClick={() => onDone(null)}
            className="rounded px-2 py-0.5 text-[11px] text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => onDone({ title, text })}
            className="rounded bg-violet-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-violet-700 disabled:bg-neutral-800 disabled:text-neutral-500"
          >
            Salvar
          </button>
        </div>
      )}
    </div>
  );
}
