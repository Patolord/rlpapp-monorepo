/**
 * The reading phase of the AI agent's pass run on the server: the editor uploads readable
 * pictures of every page, the backend reads each page with one model call, and what the calls
 * returned is merged here into the inventory, with no model in the merge.
 *
 * This file is what the editor and the backend share: the bounds of what is uploaded, the shape
 * of one page's reading, how a model's answer is checked into that shape, and the merge. Pure.
 */

/** Pages of one pass the server reads; a takeoff with more is read in the browser. */
export const SERVER_READING_MAX_PAGES = 40;
/** Pictures of one page: an A0 sheet at a readable zoom takes 20. */
export const SERVER_READING_MAX_TILES_PER_PAGE = 24;
/** Bytes of one picture. */
export const SERVER_READING_MAX_TILE_BYTES = 1_500_000;
/** Bytes of the pictures of one page together: what one model call carries. */
export const SERVER_READING_MAX_PAGE_BYTES = 6_000_000;
/** Characters of the page's selectable text sent with the pictures. */
export const SERVER_READING_MAX_TEXT_CHARS = 24_000;
/** Pages read at the same time. */
export const SERVER_READING_PARALLEL_PAGES = 4;
/** Model calls one page gets before it is given up on. */
export const SERVER_READING_MAX_ATTEMPTS = 3;

export const SERVER_READING_MAX_LEGEND = 60;
export const SERVER_READING_MAX_ROWS = 120;
export const SERVER_READING_MAX_CALLOUTS = 120;
/** Characters of what a row or callout says. */
export const SERVER_READING_MAX_SOURCE = 240;
const MAX_SHORT_TEXT = 160;
const MAX_QUANTITY = 1_000_000;

export interface ServerReadingRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A schedule row or a callout as the page says it. */
export interface ServerReadingItem {
  source: string;
  /** Pieces written on the sheet; absent when the sheet gives none. */
  quantity?: number;
  /** Where on the page it is written, in page points. */
  region?: ServerReadingRegion;
}

export interface ServerReadingLegendEntry {
  symbol: string;
  meaning: string;
}

export interface ServerReadingTitleBlock {
  sheetName?: string;
  discipline?: string;
  /** The scale as written on the sheet ("1:50", "ESC. 1/100"), not checked. */
  scale?: string;
}

/** What one model call read on one page. */
export interface ServerReadingExtraction {
  titleBlock?: ServerReadingTitleBlock;
  legend: ServerReadingLegendEntry[];
  scheduleRows: ServerReadingItem[];
  callouts: ServerReadingItem[];
  /** Why the page is not part of the takeoff (a cover sheet, another discipline). */
  outOfScope?: string;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, max) : undefined;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function regionOf(
  value: unknown,
  page: { w: number; h: number },
): ServerReadingRegion | undefined {
  const r = record(value);
  if (!r) return undefined;
  const { x, y, w, h } = r;
  if (![x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n))) return undefined;
  const x0 = Math.max(0, x as number);
  const y0 = Math.max(0, y as number);
  const x1 = Math.min(page.w, (x as number) + (w as number));
  const y1 = Math.min(page.h, (y as number) + (h as number));
  if (x1 - x0 < 1 || y1 - y0 < 1) return undefined;
  return { x: round1(x0), y: round1(y0), w: round1(x1 - x0), h: round1(y1 - y0) };
}

function itemsOf(value: unknown, page: { w: number; h: number }, max: number): ServerReadingItem[] {
  if (!Array.isArray(value)) return [];
  const out: ServerReadingItem[] = [];
  for (const raw of value) {
    const r = record(raw);
    const source = text(r?.source, SERVER_READING_MAX_SOURCE);
    if (!r || !source) continue;
    const q = r.quantity;
    const quantity =
      typeof q === "number" && Number.isFinite(q) && q > 0 && q <= MAX_QUANTITY ? q : undefined;
    const region = regionOf(r.region, page);
    out.push({
      source,
      ...(quantity !== undefined ? { quantity } : {}),
      ...(region ? { region } : {}),
    });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * A model's answer (the input of the extraction tool) checked into a page's reading: strings
 * clipped, quantities that are not positive numbers dropped, regions cut to the page. Null when
 * the answer is not an object at all, which the caller treats as a call that failed.
 */
export function normalizeServerReadingExtraction(
  raw: unknown,
  page: { w: number; h: number },
): ServerReadingExtraction | null {
  const r = record(raw);
  if (!r) return null;
  const tb = record(r.title_block);
  const sheetName = text(tb?.sheet_name, MAX_SHORT_TEXT);
  const discipline = text(tb?.discipline, MAX_SHORT_TEXT);
  const scale = text(tb?.scale, 60);
  const legend: ServerReadingLegendEntry[] = [];
  if (Array.isArray(r.legend)) {
    for (const entry of r.legend) {
      const e = record(entry);
      const symbol = text(e?.symbol, 80);
      const meaning = text(e?.meaning, MAX_SHORT_TEXT);
      if (symbol && meaning) legend.push({ symbol, meaning });
      if (legend.length >= SERVER_READING_MAX_LEGEND) break;
    }
  }
  const outOfScope = text(record(r.out_of_scope)?.reason, MAX_SHORT_TEXT);
  return {
    ...(sheetName || discipline || scale
      ? {
          titleBlock: {
            ...(sheetName ? { sheetName } : {}),
            ...(discipline ? { discipline } : {}),
            ...(scale ? { scale } : {}),
          },
        }
      : {}),
    legend,
    scheduleRows: itemsOf(r.schedule_rows, page, SERVER_READING_MAX_ROWS),
    callouts: itemsOf(r.callouts, page, SERVER_READING_MAX_CALLOUTS),
    ...(outOfScope ? { outOfScope } : {}),
  };
}

/** One page of the pass as the server left it. */
export interface ServerReadingPage {
  /** Order of the page in the pass: the drawings in the takeoff's order, then their pages. */
  index: number;
  /** The drawing's id in the takeoff. */
  drawingKey: string;
  drawingName: string;
  /** 0-based page of the drawing's PDF. */
  page: number;
  status: "done" | "failed";
  extraction?: ServerReadingExtraction;
  /** Why the page was not read, when it failed. */
  error?: string;
}

/** An inventory entry the merge proposes, in the words the inventory already uses. */
export interface ServerReadingEntry {
  /** "Quadro: ..." for a schedule row, "Chamada: ..." for a callout. */
  source: string;
  quantity?: number;
  origin: { drawingKey: string; page: number; region?: ServerReadingRegion };
  /** 0-based pages of the same drawing where the same text and quantity were read too. */
  alsoOn: number[];
}

export interface ServerReadingPageRef {
  drawingKey: string;
  drawingName: string;
  page: number;
}

export interface ServerReadingMerge {
  entries: ServerReadingEntry[];
  /** Entries left out because the inventory holds no more: the reading is then not complete. */
  dropped: number;
  /** The reading's note for the next phase, in Portuguese; empty when no page was read. */
  notes: string;
  /** Pages the server read, the ones it found out of scope included. */
  read: ServerReadingPageRef[];
  outOfScope: (ServerReadingPageRef & { reason: string })[];
  /** Pages the server could not read: they are still to read. */
  failed: (ServerReadingPageRef & { error: string })[];
}

export const SERVER_READING_SCHEDULE_PREFIX = "Quadro: ";
export const SERVER_READING_CALLOUT_PREFIX = "Chamada: ";

/** Text as compared between two entries: case, accents, punctuation and spacing aside. */
export function normalizeServerReadingText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const prefixed = (prefix: string, source: string): string => {
  // the model may have written the prefix itself
  const bare = source.replace(/^(quadro|chamada)\s*:\s*/i, "");
  return `${prefix}${bare}`;
};

const overlap = (a: ServerReadingRegion, b: ServerReadingRegion): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const pageList = (pages: readonly number[]): string =>
  [...pages]
    .sort((a, b) => a - b)
    .map((p) => p + 1)
    .join(", ");

/**
 * The pages' readings as inventory entries and a note, deterministically:
 *
 * - one entry per schedule row and per callout, in the order of the pages and, on a page, the
 *   schedule rows before the callouts, each in the order the page gave them;
 * - duplicates are collapsed conservatively. Across pages of one drawing: the same kind, the
 *   same text (`normalizeServerReadingText`) and the same written quantity keep the first, which
 *   remembers the other pages; an entry with no quantity is never collapsed across pages (two
 *   callouts that say the same on two sheets are usually two things). On one page: only when
 *   the regions overlap too (the same callout seen in two overlapping pictures);
 * - a page found out of scope gives no entry and is listed with its reason;
 * - a failed page gives nothing and is listed as still to read.
 */
export function mergeServerReading(
  pages: readonly ServerReadingPage[],
  opts: { maxEntries?: number; maxNoteChars?: number } = {},
): ServerReadingMerge {
  const maxEntries = opts.maxEntries ?? 400;
  const ordered = [...pages].sort(
    (a, b) => a.index - b.index || a.drawingKey.localeCompare(b.drawingKey) || a.page - b.page,
  );
  const entries: ServerReadingEntry[] = [];
  const read: ServerReadingPageRef[] = [];
  const outOfScope: ServerReadingMerge["outOfScope"] = [];
  const failed: ServerReadingMerge["failed"] = [];
  /** First entry by "drawing kind text quantity", for the entries that carry a quantity. */
  const byKey = new Map<string, ServerReadingEntry>();
  let dropped = 0;

  for (const page of ordered) {
    const ref = { drawingKey: page.drawingKey, drawingName: page.drawingName, page: page.page };
    if (page.status !== "done" || !page.extraction) {
      failed.push({ ...ref, error: page.error?.trim() || "sem resposta do modelo" });
      continue;
    }
    read.push(ref);
    if (page.extraction.outOfScope) {
      outOfScope.push({ ...ref, reason: page.extraction.outOfScope });
      continue;
    }
    const onThisPage: { key: string; entry: ServerReadingEntry }[] = [];
    const kinds = [
      { kind: "q", prefix: SERVER_READING_SCHEDULE_PREFIX, items: page.extraction.scheduleRows },
      { kind: "c", prefix: SERVER_READING_CALLOUT_PREFIX, items: page.extraction.callouts },
    ];
    for (const { kind, prefix, items } of kinds) {
      for (const item of items) {
        const source = prefixed(prefix, item.source);
        const norm = normalizeServerReadingText(source);
        if (!norm) continue;
        const key = `${page.drawingKey}\n${kind}\n${norm}\n${item.quantity ?? ""}`;
        // the same thing seen twice on this page: two overlapping pictures of one callout
        const twin = onThisPage.find(
          (seen) =>
            seen.key === key &&
            item.region !== undefined &&
            seen.entry.origin.region !== undefined &&
            overlap(seen.entry.origin.region, item.region),
        );
        if (twin) continue;
        // the same row on another page of the drawing: a schedule repeated on every sheet
        const earlier = item.quantity !== undefined ? byKey.get(key) : undefined;
        if (earlier && earlier.origin.page !== page.page) {
          if (!earlier.alsoOn.includes(page.page)) earlier.alsoOn.push(page.page);
          continue;
        }
        if (entries.length >= maxEntries) {
          dropped++;
          continue;
        }
        const entry: ServerReadingEntry = {
          source,
          ...(item.quantity !== undefined ? { quantity: item.quantity } : {}),
          origin: {
            drawingKey: page.drawingKey,
            page: page.page,
            ...(item.region ? { region: item.region } : {}),
          },
          alsoOn: [],
        };
        entries.push(entry);
        onThisPage.push({ key, entry });
        if (item.quantity !== undefined && !byKey.has(key)) byKey.set(key, entry);
      }
    }
  }

  return {
    entries,
    dropped,
    notes: readingNotes(ordered, entries, outOfScope, opts.maxNoteChars ?? 4000),
    read,
    outOfScope,
    failed,
  };
}

/**
 * The note the reading leaves for the planning phase: per sheet what the title block says (the
 * scale as written) and the legend, the entries kept once for several pages, and the pages out
 * of scope in the form the in-browser reading writes them. Cut to `maxChars`: every sheet's
 * title block first, the legends while there is room.
 */
function readingNotes(
  pages: readonly ServerReadingPage[],
  entries: readonly ServerReadingEntry[],
  outOfScope: ServerReadingMerge["outOfScope"],
  maxChars: number,
): string {
  const done = pages.filter((p) => p.status === "done" && p.extraction);
  if (done.length === 0) return "";
  const tail =
    outOfScope.length > 0
      ? `\n\nPáginas fora do escopo:\n- ${outOfScope
          .map((p) => `${p.drawingName}, página ${p.page + 1}: ${p.reason}`)
          .join("\n- ")}`
      : "";
  const head = `Leitura das pranchas feita no servidor, uma página por chamada ao modelo: ${done.length} ${done.length === 1 ? "página lida" : "páginas lidas"}, ${entries.length} ${entries.length === 1 ? "entrada" : "entradas"} no inventário. Confira a escala escrita com measure antes de usá-la.`;
  const room = Math.max(0, maxChars - tail.length);
  let body = head;
  const add = (line: string): boolean => {
    if (body.length + 1 + line.length > room) return false;
    body += `\n${line}`;
    return true;
  };
  const inScope = done.filter((p) => !p.extraction?.outOfScope);
  let cut = false;
  for (const p of inScope) {
    const tb = p.extraction?.titleBlock;
    const parts = [
      tb?.sheetName ? `"${tb.sheetName}"` : "",
      tb?.discipline ? `disciplina: ${tb.discipline}` : "",
      tb?.scale ? `escala escrita: ${tb.scale}` : "sem escala escrita",
    ].filter(Boolean);
    if (!add(`- ${p.drawingName}, página ${p.page + 1}: ${parts.join(" · ")}`)) {
      cut = true;
      break;
    }
  }
  if (!cut) {
    for (const p of inScope) {
      const legend = p.extraction?.legend ?? [];
      if (legend.length === 0) continue;
      const line = `Legenda (${p.drawingName}, página ${p.page + 1}): ${legend
        .map((l) => `${l.symbol} = ${l.meaning}`)
        .join("; ")}`;
      if (!add(line.slice(0, 600))) {
        cut = true;
        break;
      }
    }
  }
  if (!cut) {
    const repeated = entries.filter((e) => e.alsoOn.length > 0);
    if (repeated.length > 0) {
      add(
        `Entradas lidas em mais de uma página da mesma prancha (ficou uma só): ${repeated
          .slice(0, 12)
          .map((e) => `"${e.source}" (páginas ${pageList([e.origin.page, ...e.alsoOn])})`)
          .join("; ")}${repeated.length > 12 ? "..." : ""}`.slice(0, 900),
      );
    }
  }
  return `${body}${tail}`.slice(0, maxChars);
}
