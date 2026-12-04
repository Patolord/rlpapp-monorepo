import { describe, expect, test } from "vitest";
import {
  mergeServerReading,
  normalizeServerReadingExtraction,
  normalizeServerReadingText,
  type ServerReadingExtraction,
  type ServerReadingPage,
} from "../src/takeoff/agentServerReading";

const PAGE = { w: 2384, h: 1684 };

const extraction = (over: Partial<ServerReadingExtraction> = {}): ServerReadingExtraction => ({
  legend: [],
  scheduleRows: [],
  callouts: [],
  ...over,
});

const page = (
  index: number,
  over: Partial<ServerReadingPage> = {},
): ServerReadingPage => ({
  index,
  drawingKey: "d1",
  drawingName: "planta.pdf",
  page: index,
  status: "done",
  extraction: extraction(),
  ...over,
});

describe("normalizeServerReadingExtraction", () => {
  test("keeps what is well formed and clips the rest to the page", () => {
    const out = normalizeServerReadingExtraction(
      {
        title_block: { sheet_name: "  AC-01   Térreo ", discipline: "Ar condicionado", scale: "1:50" },
        legend: [
          { symbol: "GR", meaning: "grelha de retorno" },
          { symbol: "", meaning: "sem símbolo" },
          "lixo",
        ],
        schedule_rows: [
          { source: "SS-05 split 12.000 BTU", quantity: 3, region: { x: 2300, y: 100, w: 200, h: 40 } },
          { source: "  ", quantity: 1 },
          { source: "VE-01", quantity: -2 },
          { source: "VE-02", quantity: "4" },
        ],
        callouts: [{ source: "grelha 50x30", region: { x: 9000, y: 9000, w: 10, h: 10 } }],
        out_of_scope: null,
      },
      PAGE,
    );
    expect(out).toEqual({
      titleBlock: { sheetName: "AC-01 Térreo", discipline: "Ar condicionado", scale: "1:50" },
      legend: [{ symbol: "GR", meaning: "grelha de retorno" }],
      scheduleRows: [
        // the region is cut at the page's edge
        { source: "SS-05 split 12.000 BTU", quantity: 3, region: { x: 2300, y: 100, w: 84, h: 40 } },
        // a quantity that is not a positive number is not a quantity
        { source: "VE-01" },
        { source: "VE-02" },
      ],
      // a region off the page is dropped, the callout stays
      callouts: [{ source: "grelha 50x30" }],
    });
  });

  test("an answer that is not an object is no reading", () => {
    expect(normalizeServerReadingExtraction(null, PAGE)).toBeNull();
    expect(normalizeServerReadingExtraction("texto", PAGE)).toBeNull();
    expect(normalizeServerReadingExtraction([], PAGE)).toBeNull();
  });

  test("an empty object is a page with nothing on it", () => {
    expect(normalizeServerReadingExtraction({}, PAGE)).toEqual(extraction());
  });

  test("keeps the reason of a page out of scope", () => {
    expect(
      normalizeServerReadingExtraction({ out_of_scope: { reason: "Capa do projeto" } }, PAGE),
    ).toEqual(extraction({ outOfScope: "Capa do projeto" }));
  });
});

describe("mergeServerReading", () => {
  test("one entry per schedule row and callout, prefixed, with where it was read", () => {
    const merged = mergeServerReading([
      page(0, {
        extraction: extraction({
          scheduleRows: [
            { source: "SS-05 split", quantity: 3, region: { x: 10, y: 20, w: 100, h: 30 } },
          ],
          callouts: [{ source: "grelha 50x30" }, { source: "Chamada: duto 300x200", quantity: 2 }],
        }),
      }),
    ]);
    expect(merged.entries).toEqual([
      {
        source: "Quadro: SS-05 split",
        quantity: 3,
        origin: { drawingKey: "d1", page: 0, region: { x: 10, y: 20, w: 100, h: 30 } },
        alsoOn: [],
      },
      { source: "Chamada: grelha 50x30", origin: { drawingKey: "d1", page: 0 }, alsoOn: [] },
      // a prefix the model wrote itself is not doubled
      {
        source: "Chamada: duto 300x200",
        quantity: 2,
        origin: { drawingKey: "d1", page: 0 },
        alsoOn: [],
      },
    ]);
    expect(merged.read).toEqual([{ drawingKey: "d1", drawingName: "planta.pdf", page: 0 }]);
    expect(merged.failed).toEqual([]);
    expect(merged.dropped).toBe(0);
  });

  test("the order is the pages', whatever order they arrive in", () => {
    const pages = [
      page(2, { extraction: extraction({ callouts: [{ source: "C" }] }) }),
      page(0, {
        extraction: extraction({
          callouts: [{ source: "A2" }],
          scheduleRows: [{ source: "A1", quantity: 1 }],
        }),
      }),
      page(1, { extraction: extraction({ callouts: [{ source: "B" }] }) }),
    ];
    const sources = (list: ServerReadingPage[]) =>
      mergeServerReading(list).entries.map((e) => e.source);
    const expected = ["Quadro: A1", "Chamada: A2", "Chamada: B", "Chamada: C"];
    expect(sources(pages)).toEqual(expected);
    expect(sources([...pages].reverse())).toEqual(expected);
  });

  test("the same row with the same quantity on two pages of a drawing is kept once", () => {
    const row = { source: "SS-05 Split 12.000 BTU", quantity: 3 };
    const merged = mergeServerReading([
      page(0, { extraction: extraction({ scheduleRows: [row] }) }),
      page(1, {
        extraction: extraction({ scheduleRows: [{ ...row, source: "ss-05 — split 12.000 BTU." }] }),
      }),
      page(2, { extraction: extraction({ scheduleRows: [row] }) }),
    ]);
    expect(merged.entries).toHaveLength(1);
    expect(merged.entries[0]).toMatchObject({
      source: "Quadro: SS-05 Split 12.000 BTU",
      origin: { drawingKey: "d1", page: 0 },
      alsoOn: [1, 2],
    });
    expect(merged.notes).toContain("páginas 1, 2, 3");
  });

  test("in doubt, both stay", () => {
    const merged = mergeServerReading([
      page(0, {
        extraction: extraction({
          scheduleRows: [{ source: "VE-01", quantity: 2 }],
          callouts: [{ source: "grelha 50x30" }, { source: "VE-01", quantity: 2 }],
        }),
      }),
      page(1, {
        extraction: extraction({
          // another quantity, no quantity, another drawing: none is the same entry
          scheduleRows: [{ source: "VE-01", quantity: 4 }],
          callouts: [{ source: "grelha 50x30" }],
        }),
      }),
      page(2, {
        drawingKey: "d2",
        drawingName: "cobertura.pdf",
        page: 0,
        extraction: extraction({ scheduleRows: [{ source: "VE-01", quantity: 2 }] }),
      }),
    ]);
    expect(merged.entries.map((e) => [e.source, e.quantity, e.origin.drawingKey, e.origin.page])).toEqual([
      ["Quadro: VE-01", 2, "d1", 0],
      ["Chamada: grelha 50x30", undefined, "d1", 0],
      // a callout is not the schedule row of the same text
      ["Chamada: VE-01", 2, "d1", 0],
      ["Quadro: VE-01", 4, "d1", 1],
      ["Chamada: grelha 50x30", undefined, "d1", 1],
      ["Quadro: VE-01", 2, "d2", 0],
    ]);
    expect(merged.entries.every((e) => e.alsoOn.length === 0)).toBe(true);
  });

  test("on one page, only overlapping regions make two readings one", () => {
    const merged = mergeServerReading([
      page(0, {
        extraction: extraction({
          callouts: [
            { source: "grelha 50x30", region: { x: 100, y: 100, w: 80, h: 20 } },
            // the same callout in the overlap of two pictures
            { source: "Grelha 50x30", region: { x: 110, y: 104, w: 80, h: 20 } },
            // the same words elsewhere on the sheet: another grille
            { source: "grelha 50x30", region: { x: 900, y: 700, w: 80, h: 20 } },
            // no region to tell: kept
            { source: "grelha 50x30" },
          ],
        }),
      }),
    ]);
    expect(merged.entries.map((e) => e.origin.region?.x)).toEqual([100, 900, undefined]);
  });

  test("a page out of scope gives no entry and is listed with its reason", () => {
    const merged = mergeServerReading([
      page(0, { extraction: extraction({ callouts: [{ source: "grelha 50x30" }] }) }),
      page(1, {
        extraction: extraction({
          outOfScope: "Planta de estrutura",
          callouts: [{ source: "pilar P1" }],
        }),
      }),
    ]);
    expect(merged.entries.map((e) => e.source)).toEqual(["Chamada: grelha 50x30"]);
    expect(merged.outOfScope).toEqual([
      { drawingKey: "d1", drawingName: "planta.pdf", page: 1, reason: "Planta de estrutura" },
    ]);
    // read all the same: the page was looked at
    expect(merged.read.map((p) => p.page)).toEqual([0, 1]);
    expect(merged.notes).toMatch(/\n\nPáginas fora do escopo:\n- planta\.pdf, página 2: Planta de estrutura$/);
  });

  test("a failed page gives nothing and is listed as still to read", () => {
    const merged = mergeServerReading([
      page(0, { extraction: extraction({ callouts: [{ source: "grelha 50x30" }] }) }),
      page(1, { status: "failed", extraction: undefined, error: "Anthropic HTTP 529" }),
      // done with no extraction is not a reading either
      page(2, { extraction: undefined }),
    ]);
    expect(merged.entries).toHaveLength(1);
    expect(merged.read.map((p) => p.page)).toEqual([0]);
    expect(merged.failed).toEqual([
      { drawingKey: "d1", drawingName: "planta.pdf", page: 1, error: "Anthropic HTTP 529" },
      { drawingKey: "d1", drawingName: "planta.pdf", page: 2, error: "sem resposta do modelo" },
    ]);
  });

  test("no page read leaves no note", () => {
    const merged = mergeServerReading([page(0, { status: "failed", extraction: undefined })]);
    expect(merged.notes).toBe("");
    expect(merged.entries).toEqual([]);
  });

  test("the note carries each sheet's title block, scale as written and legend", () => {
    const merged = mergeServerReading([
      page(0, {
        extraction: extraction({
          titleBlock: { sheetName: "AC-01 Térreo", discipline: "Ar condicionado", scale: "1:50" },
          legend: [{ symbol: "GR", meaning: "grelha de retorno" }],
          callouts: [{ source: "grelha 50x30" }],
        }),
      }),
      page(1),
    ]);
    expect(merged.notes).toContain(
      '- planta.pdf, página 1: "AC-01 Térreo" · disciplina: Ar condicionado · escala escrita: 1:50',
    );
    expect(merged.notes).toContain("- planta.pdf, página 2: sem escala escrita");
    expect(merged.notes).toContain("Legenda (planta.pdf, página 1): GR = grelha de retorno");
    expect(merged.notes).toContain("2 páginas lidas, 1 entrada no inventário");
  });

  test("the note fits its limit and keeps the pages out of scope", () => {
    const legend = Array.from({ length: 40 }, (_, i) => ({
      symbol: `S${i}`,
      meaning: "um significado comprido o bastante para encher a nota",
    }));
    const merged = mergeServerReading(
      [
        ...Array.from({ length: 12 }, (_, i) => page(i, { extraction: extraction({ legend }) })),
        page(12, { extraction: extraction({ outOfScope: "Capa" }) }),
      ],
      { maxNoteChars: 1500 },
    );
    expect(merged.notes.length).toBeLessThanOrEqual(1500);
    expect(merged.notes).toMatch(/Páginas fora do escopo:\n- planta\.pdf, página 13: Capa$/);
  });

  test("entries beyond what the inventory holds are counted, not kept", () => {
    const merged = mergeServerReading(
      [
        page(0, {
          extraction: extraction({
            callouts: Array.from({ length: 5 }, (_, i) => ({ source: `item ${i}` })),
          }),
        }),
      ],
      { maxEntries: 3 },
    );
    expect(merged.entries).toHaveLength(3);
    expect(merged.dropped).toBe(2);
  });
});

test("normalizeServerReadingText ignores case, accents, punctuation and spacing", () => {
  expect(normalizeServerReadingText("  Grelha  de RETORNO — 50x30 cm. ")).toBe(
    "grelha de retorno 50x30 cm",
  );
});
