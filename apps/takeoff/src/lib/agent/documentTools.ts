/**
 * The job's documents that are not drawings (memorial descritivo, specification, equipment list,
 * scope), as the agent reads them. Nothing is marked on them: they say what is in scope, what the
 * equipment and materials must be, and sometimes how many; the drawings still say where.
 */
import { DOCUMENT_KIND_LABELS, searchDocument, sliceDocument } from "../projectDocuments";
import { optNum, optStr, str } from "./args";
import { type AgentTool, json, ToolError } from "./toolTypes";

const MAX_HITS = 20;

const readDocument: AgentTool = {
  name: "read_document",
  title: "Ler documento do projeto",
  description:
    'Read one of the job\'s documents that are not drawings: the memorial descritivo, a technical specification, an equipment list, the scope or the request for quotation, as the user attached them (get_takeoff lists them under documents, with the note the user wrote). Give search to find where words appear (accents and case ignored, any of the words; "escopo exaustão dreno"): use it first on a long document instead of reading it end to end. Give from_page and to_page to read pages in full; a long range comes back in parts, with next_page to ask for the rest. A spreadsheet\'s pages are its sheets (in runs of rows), its cells separated by " | ".',
  inputSchema: {
    type: "object",
    properties: {
      document_id: { type: "string", description: "The document's id, from get_takeoff." },
      search: {
        type: "string",
        description: "Words to look for; the result lists the lines holding them, by page.",
      },
      from_page: { type: "number", description: "First page to read (from 1). Default 1." },
      to_page: { type: "number", description: "Last page to read. Default: as many as fit." },
    },
    required: ["document_id"],
  },
  readOnly: true,
  async run(args, ctx) {
    const id = str(args, "document_id");
    const documents = ctx.project().documents ?? [];
    const document = documents.find((d) => d.id === id);
    if (!document) {
      throw new ToolError(
        documents.length === 0
          ? "This takeoff has no documents besides the drawings."
          : `No document "${id}". The documents are: ${documents.map((d) => `${d.id} ("${d.name}")`).join(", ")}.`,
      );
    }
    const text = await ctx.documentText(document);
    const head = {
      document_id: document.id,
      name: document.name,
      kind: DOCUMENT_KIND_LABELS[document.kind],
      ...(document.note ? { user_note: document.note } : {}),
      page_count: text.pages.length,
    };
    if (text.pages.length === 0 || text.pages.every((p) => !p.text.trim())) {
      return json({
        ...head,
        note: "The document has no readable text (a scan, or an empty file). Say so in your report: the user can attach a searchable copy.",
      });
    }
    const search = optStr(args, "search");
    if (search) {
      const found = searchDocument(text, search, MAX_HITS);
      return json({
        ...head,
        search,
        total_hits: found.total_hits,
        ...(found.total_hits > found.hits.length
          ? { note: `Showing the ${found.hits.length} lines that hold the most of the words.` }
          : {}),
        ...(found.total_hits === 0
          ? { note: "None of the words appear. Try other words, or read the first pages." }
          : {}),
        hits: found.hits,
      });
    }
    const from = optNum(args, "from_page", { min: 1 }) ?? 1;
    const to = optNum(args, "to_page", { min: 1 }) ?? text.pages.length;
    if (from > text.pages.length) {
      throw new ToolError(`The document has ${text.pages.length} pages.`);
    }
    const slice = sliceDocument(text, from, to);
    return json({
      ...head,
      pages: slice.pages,
      ...(slice.pages_without_text.length > 0
        ? {
            pages_without_text: slice.pages_without_text,
            note: "Those pages have no selectable text (scanned).",
          }
        : {}),
      ...(slice.next_page ? { next_page: slice.next_page } : {}),
    });
  },
};

export const DOCUMENT_TOOLS: readonly AgentTool[] = [readDocument];
