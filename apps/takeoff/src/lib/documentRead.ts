/**
 * The text of a project document, as the AI agent reads it (read_document): a PDF page by page,
 * a workbook sheet by sheet, a text file in runs of lines. The bytes come the way a drawing's do
 * (`readPdfBytes`: the cloud storage on the web, the dev server in browser mode), and the text of
 * the last few documents is kept while the app is open.
 */
import * as pdfjs from "pdfjs-dist";
import { extractText, textLinesIn } from "./pdf/text";
import {
  chunkLines,
  type DocumentPage,
  type DocumentText,
  documentFormat,
  SHEET_PAGE_ROWS,
  TEXT_PAGE_LINES,
} from "./projectDocuments";
// also sets pdf.js's worker, which getDocument below needs
import { readPdfBytes } from "./session";
import type { ProjectDocument } from "./types";

const MAX_CACHED = 4;
const cache = new Map<string, Promise<DocumentText>>();

export function readDocumentText(doc: ProjectDocument): Promise<DocumentText> {
  // a note the user wrote carries its text: no file to read
  if (doc.text !== undefined) {
    return Promise.resolve({ pages: chunkLines(doc.text.split(/\r?\n/), TEXT_PAGE_LINES, "") });
  }
  const path = doc.path;
  if (!path) return Promise.reject(new Error(`"${doc.name}" não tem arquivo.`));
  const cached = cache.get(path);
  if (cached) return cached;
  const reading = load(doc, path);
  cache.set(path, reading);
  void reading.catch(() => {
    if (cache.get(path) === reading) cache.delete(path);
  });
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined || oldest === path) break;
    cache.delete(oldest);
  }
  return reading;
}

async function load(doc: ProjectDocument, path: string): Promise<DocumentText> {
  const format = documentFormat(doc.name, doc.contentType);
  if (!format) throw new Error(`O app não lê arquivos como "${doc.name}".`);
  const bytes = await readPdfBytes(path);
  if (format === "pdf") return { pages: await pdfPages(bytes) };
  if (format === "xlsx") return { pages: await sheetPages(bytes) };
  const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
  return { pages: chunkLines(lines, TEXT_PAGE_LINES, "") };
}

async function pdfPages(bytes: Uint8Array): Promise<DocumentPage[]> {
  // pdf.js takes the buffer over: a copy keeps the cached bytes usable
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const pdf = await task.promise;
    const pages: DocumentPage[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const boxes = await extractText(page);
      const lines = textLinesIn(boxes, {
        minX: Number.NEGATIVE_INFINITY,
        minY: Number.NEGATIVE_INFINITY,
        maxX: Number.POSITIVE_INFINITY,
        maxY: Number.POSITIVE_INFINITY,
      });
      pages.push({ label: `página ${n}`, text: lines.join("\n") });
      page.cleanup();
    }
    return pages;
  } finally {
    void task.destroy();
  }
}

async function sheetPages(bytes: Uint8Array): Promise<DocumentPage[]> {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes.slice().buffer);
  const pages: DocumentPage[] = [];
  for (const sheet of book.worksheets) {
    const rows: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: false }, (cell) => {
        const text = cell.text.replace(/\s+/g, " ").trim();
        if (text) cells.push(text);
      });
      if (cells.length > 0) rows.push(cells.join(" | "));
    });
    pages.push(...chunkLines(rows, SHEET_PAGE_ROWS, `Planilha ${sheet.name}`));
  }
  return pages;
}
