/**
 * The job's documents that are not drawings (memorial descritivo, specification, equipment list,
 * scope) and the notes the user writes: the edits that file them on a takeoff, which folder of the
 * takeoff's files an added file goes to, and the pure part of how the AI agent reads them
 * (read_document): their text split in pages, a slice of pages, and a search. Getting the text out
 * of the file is lib/documentRead.ts.
 */
import { foldName } from "./text";
import { newId, type Project, type ProjectDocument, type ProjectDocumentKind } from "./types";

export const DOCUMENT_KIND_LABELS: Record<ProjectDocumentKind, string> = {
  memorial: "Memorial descritivo",
  especificacao: "Especificação técnica",
  equipamentos: "Lista de equipamentos",
  escopo: "Escopo / pedido de cotação",
  outro: "Outro",
  nota: "Nota do usuário",
};

/** The kinds a file can be given (a note is written in the app, never uploaded). */
export const DOCUMENT_KINDS = (Object.keys(DOCUMENT_KIND_LABELS) as ProjectDocumentKind[]).filter(
  (k) => k !== "nota",
);

export const isNote = (d: ProjectDocument): boolean => d.kind === "nota";

/** Longest note text and title. */
export const MAX_NOTE_TEXT = 8000;
export const MAX_NOTE_TITLE = 120;

/** What the file picker offers: the formats lib/documentRead.ts reads. */
export const DOCUMENT_ACCEPT =
  ".pdf,.xlsx,.csv,.txt,.md,application/pdf,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const MAX_DOCUMENT_NOTE = 300;

export type DocumentFormat = "pdf" | "xlsx" | "csv" | "text";

/** How a file is read, from its name and media type; null for a format the app cannot read. */
export function documentFormat(name: string, contentType?: string): DocumentFormat | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (ext === "pdf" || contentType === "application/pdf") return "pdf";
  if (ext === "xlsx" || contentType?.includes("spreadsheetml")) return "xlsx";
  if (ext === "csv" || contentType === "text/csv") return "csv";
  if (ext === "txt" || ext === "md" || contentType?.startsWith("text/")) return "text";
  return null;
}

/** A first guess at what a document is, from its file name; the user can change it. */
export function guessDocumentKind(name: string): ProjectDocumentKind {
  const n = foldName(name);
  if (/memorial/.test(n)) return "memorial";
  if (/especifica|caderno de encargo/.test(n)) return "especificacao";
  if (/equipamento|lista de material|quadro de/.test(n)) return "equipamentos";
  if (/escopo|cotac|rfq|pedido/.test(n)) return "escopo";
  return "outro";
}

/** A PDF whose name says it is a document of the job, not a drawing. */
const DOCUMENT_PDF_NAME =
  /memorial|descritivo|especifica|caderno de encargo|escopo|cotac|\brfq\b|lista de (equipamento|materia)|termo de referencia/;

/**
 * Which folder of the takeoff's files an added file goes to: a PDF is a drawing unless its name
 * says it is a memorial, a specification or the like; a spreadsheet or a text file is a document;
 * null for a file the app cannot read. The user can move it to the other folder before creating.
 */
export function fileFolder(name: string, contentType?: string): "drawing" | "document" | null {
  const format = documentFormat(name, contentType);
  if (!format) return null;
  if (format !== "pdf") return "document";
  return DOCUMENT_PDF_NAME.test(foldName(name)) ? "document" : "drawing";
}

export interface NewDocument {
  name: string;
  path: string | null;
  contentType?: string;
}

/** File documents on the takeoff; ids in the order given. */
export function addDocuments(
  project: Project,
  entries: readonly NewDocument[],
  now: number,
): { project: Project; ids: string[] } {
  const added: ProjectDocument[] = entries.map((e) => ({
    id: newId(),
    name: e.name,
    path: e.path,
    kind: guessDocumentKind(e.name),
    ...(e.contentType ? { contentType: e.contentType } : {}),
    addedAt: now,
  }));
  if (added.length === 0) return { project, ids: [] };
  return {
    project: { ...project, documents: [...(project.documents ?? []), ...added] },
    ids: added.map((d) => d.id),
  };
}

/** A note's title when the user gave none: the start of its first line. */
export function noteTitle(title: string, text: string): string {
  const t = title.trim().slice(0, MAX_NOTE_TITLE);
  if (t) return t;
  const first = text.trim().split("\n")[0]?.trim() ?? "";
  if (!first) return "Nota";
  return first.length > 60 ? `${first.slice(0, 60)}…` : first;
}

/** File a note the user wrote; null when it has no text. */
export function addNote(
  project: Project,
  note: { title: string; text: string },
  now: number,
): { project: Project; id: string } | null {
  const text = note.text.trim().slice(0, MAX_NOTE_TEXT);
  if (!text) return null;
  const doc: ProjectDocument = {
    id: newId(),
    name: noteTitle(note.title, text),
    path: null,
    kind: "nota",
    text,
    addedAt: now,
  };
  return { project: { ...project, documents: [...(project.documents ?? []), doc] }, id: doc.id };
}

export type DocumentPatch = Partial<Pick<ProjectDocument, "kind" | "note" | "name" | "text">>;

export function updateDocument(project: Project, id: string, patch: DocumentPatch): Project {
  const docs = project.documents ?? [];
  if (!docs.some((d) => d.id === id)) return project;
  return {
    ...project,
    documents: docs.map((d) => {
      if (d.id !== id) return d;
      const next: ProjectDocument = { ...d };
      // a file cannot become a note, nor a note a file
      if (patch.kind && patch.kind !== "nota" && !isNote(d)) next.kind = patch.kind;
      if (isNote(d) && patch.text !== undefined) {
        const text = patch.text.trim().slice(0, MAX_NOTE_TEXT);
        if (text) next.text = text;
      }
      if (patch.name !== undefined) {
        const name = isNote(d)
          ? noteTitle(patch.name, next.text ?? "")
          : patch.name.trim().slice(0, 200);
        if (name) next.name = name;
      }
      if (patch.note !== undefined) {
        const note = patch.note.trim().slice(0, MAX_DOCUMENT_NOTE);
        if (note) next.note = note;
        else delete next.note;
      }
      return next;
    }),
  };
}

export function removeDocument(project: Project, id: string): Project {
  const docs = project.documents ?? [];
  if (!docs.some((d) => d.id === id)) return project;
  const rest = docs.filter((d) => d.id !== id);
  if (rest.length > 0) return { ...project, documents: rest };
  const { documents: _gone, ...without } = project;
  return without;
}

/** Characters of a note the kickoff of a phase quotes; past them, read_document reads the rest. */
export const KICKOFF_NOTE_CHARS = 600;

/**
 * What every phase of a pass is told about the documents, so it knows they exist without a
 * call: one line per file, and the user's notes quoted (the start of a long one). Empty when
 * there are none.
 */
export function documentsKickoff(project: Project): string {
  const docs = project.documents ?? [];
  const files = docs.filter((d) => !isNote(d));
  const notes = docs.filter(isNote);
  const parts: string[] = [];
  if (files.length > 0) {
    const lines = files.map((d) => {
      const note = d.note ? ` Nota do usuário: ${d.note}` : "";
      return `- ${d.id}: "${d.name}" (${DOCUMENT_KIND_LABELS[d.kind]}).${note}`;
    });
    parts.push(
      `Documentos do projeto além das plantas (leia com read_document, pelo id):\n${lines.join("\n")}`,
    );
  }
  if (notes.length > 0) {
    const quoted = notes.map((d) => {
      const text = d.text ?? "";
      const cut =
        text.length > KICKOFF_NOTE_CHARS
          ? `${text.slice(0, KICKOFF_NOTE_CHARS)}… (continua: read_document ${d.id})`
          : text;
      return `- "${d.name}" (${d.id}):\n"""\n${cut}\n"""`;
    });
    parts.push(`Notas do usuário sobre o projeto:\n${quoted.join("\n")}`);
  }
  return parts.join("\n\n");
}

/** One page of a document's text: a PDF page, a sheet of a workbook, a run of lines of a text file. */
export interface DocumentPage {
  /** How the page is named to the agent ("página 3", "Planilha Equipamentos, linhas 1–200"). */
  label: string;
  text: string;
}

export interface DocumentText {
  pages: DocumentPage[];
}

/** Lines per page of a text file, and rows per page of a sheet. */
export const TEXT_PAGE_LINES = 80;
export const SHEET_PAGE_ROWS = 200;

/**
 * Lines cut into pages of `size`, labelled with their line numbers (`prefix` names the sheet);
 * one page for a short text.
 */
export function chunkLines(lines: readonly string[], size: number, prefix: string): DocumentPage[] {
  const kept = trimBlank(lines);
  if (kept.length === 0) return [];
  const sep = prefix ? `${prefix}, ` : "";
  if (kept.length <= size) {
    return [{ label: prefix || "texto", text: kept.join("\n") }];
  }
  const pages: DocumentPage[] = [];
  for (let i = 0; i < kept.length; i += size) {
    const part = kept.slice(i, i + size);
    pages.push({ label: `${sep}linhas ${i + 1}–${i + part.length}`, text: part.join("\n") });
  }
  return pages;
}

function trimBlank(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start++;
  while (end > start && !lines[end - 1].trim()) end--;
  return lines.slice(start, end).map((l) => l.trimEnd());
}

/** Characters one read_document call returns at most: a long specification is read in parts. */
export const DOCUMENT_READ_CHARS = 12_000;

export interface DocumentSlice {
  page_count: number;
  pages: { page: number; label: string; text: string }[];
  /** Pages of the range with no text (a scan, or text drawn as outlines). */
  pages_without_text: number[];
  /** The next page to ask for, when the range did not fit. */
  next_page?: number;
}

/** Pages `from`..`to` (from 1, inclusive) of the text, cut where they pass `maxChars`. */
export function sliceDocument(
  doc: DocumentText,
  from: number,
  to: number,
  maxChars = DOCUMENT_READ_CHARS,
): DocumentSlice {
  const count = doc.pages.length;
  const first = Math.min(Math.max(1, Math.floor(from)), Math.max(1, count));
  const last = Math.min(count, Math.max(first, Math.floor(to)));
  const out: DocumentSlice = { page_count: count, pages: [], pages_without_text: [] };
  let used = 0;
  for (let n = first; n <= last; n++) {
    const page = doc.pages[n - 1];
    if (!page.text.trim()) {
      out.pages_without_text.push(n);
      continue;
    }
    const room = maxChars - used;
    if (page.text.length > room) {
      if (out.pages.length === 0) {
        // a single page longer than a call: its start, and the rest is not reachable by page
        out.pages.push({ page: n, label: page.label, text: `${page.text.slice(0, room)}…` });
        if (n < last) out.next_page = n + 1;
      } else {
        out.next_page = n;
      }
      return out;
    }
    out.pages.push({ page: n, label: page.label, text: page.text });
    used += page.text.length;
  }
  return out;
}

export interface DocumentHit {
  page: number;
  label: string;
  /** The matching line with the one before and after it. */
  excerpt: string;
  /** How many of the searched words it holds. */
  matched: number;
}

const MAX_EXCERPT = 400;

/**
 * Where the words of `query` appear in the text: each line holding any of them, with its
 * neighbours, the lines holding the most of them first. Accents and case are ignored, and a word
 * matches inside a longer one ("exaust" finds "exaustão").
 */
export function searchDocument(
  doc: DocumentText,
  query: string,
  maxHits = 20,
): { total_hits: number; hits: DocumentHit[] } {
  const terms = [
    ...new Set(
      foldName(query)
        .split(/[\s,;]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2),
    ),
  ];
  if (terms.length === 0) return { total_hits: 0, hits: [] };
  const hits: (DocumentHit & { order: number })[] = [];
  doc.pages.forEach((page, p) => {
    const lines = page.text.split("\n");
    let lastTaken = -2;
    lines.forEach((line, i) => {
      const folded = foldName(line);
      const matched = terms.filter((t) => folded.includes(t)).length;
      if (matched === 0) return;
      // a hit right after another shares its excerpt: keep the first, credit the best count
      if (i - lastTaken <= 1 && hits.length > 0) {
        const prev = hits[hits.length - 1];
        prev.matched = Math.max(prev.matched, matched);
        prev.excerpt = excerpt(lines, prev.order - p * 1e6, i);
        lastTaken = i;
        return;
      }
      lastTaken = i;
      hits.push({
        page: p + 1,
        label: page.label,
        excerpt: excerpt(lines, i, i),
        matched,
        order: p * 1e6 + i,
      });
    });
  });
  const ranked = [...hits].sort((a, b) => b.matched - a.matched || a.order - b.order);
  return {
    total_hits: hits.length,
    hits: ranked.slice(0, maxHits).map(({ order: _o, ...h }) => h),
  };
}

function excerpt(lines: readonly string[], from: number, to: number): string {
  const text = lines
    .slice(Math.max(0, from - 1), Math.min(lines.length, to + 2))
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
  return text.length > MAX_EXCERPT ? `${text.slice(0, MAX_EXCERPT)}…` : text;
}
