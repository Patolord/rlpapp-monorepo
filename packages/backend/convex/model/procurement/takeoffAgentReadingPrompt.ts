import {
  normalizeServerReadingExtraction,
  type ServerReadingExtraction,
  type ServerReadingRegion,
} from "@rlpapp/shared/takeoff/agentServerReading";

/**
 * The one model call that reads one page of a pass on the server: the fixed
 * extraction prompt, the tool the model answers through, the request body and
 * what a response means. Pure, so the request and the reading of the answer
 * are tested with no network.
 */

export const READING_TOOL_NAME = "record_page_reading";

const READING_SYSTEM = `You read ONE sheet of a building-services drawing set from Brazil (air conditioning, ventilation, exhaust, stair pressurisation, VRF, ducts, refrigerant piping) for a quantity takeoff. Other calls read the other sheets and a later step merges what each one found, so report only what is written on this sheet.

You get the sheet as several pictures. Each picture shows one part of the page at a readable zoom, with a coordinate grid labelled in page points, and is introduced by the region of the page it shows. Neighbouring pictures overlap a little: something that appears in two pictures is one thing, so report it once. You also get the page's selectable text with the page coordinates of each run. Treat that text as a hint: many sheets carry their text as outlines and CAD exports misplace runs. What the pictures show is what counts.

Read every picture, then call ${READING_TOOL_NAME} exactly once. Do not answer in prose.

What to record:
- title_block: the sheet name or number, the discipline, and the scale exactly as written (do not compute or convert it). Leave a field out when the sheet does not give it.
- legend: every entry of the legend or symbol key: the symbol or tag, and what it stands for.
- schedule_rows: one item per row of every schedule or equipment table (quadro de equipamentos, quadro de cargas, lista de materiais). "source" says what the row asks for in the sheet's own words (tag, description, capacity or size); "quantity" is the number of pieces the row gives, left out when the row gives none; "region" is where the row is on the page.
- callouts: one item per callout, tag or note on the drawing itself that asks for something to be supplied or installed (a grille with its size, a duct size on a run, an equipment tag, a diffuser, a damper). "source" in the sheet's own words; "quantity" only when the callout itself states one ("3x", "(2 un.)"); "region" where it is written. The same tag written at several places is several callouts: record each with its own region. Do not count symbols and do not invent quantities.
- out_of_scope: set it, with a short reason, only when the sheet has nothing to take off for these systems (a cover sheet, an index, another discipline such as structure or electrical). A sheet of general notes that specify materials is in scope.

Write "source", the legend and the reason in Portuguese, as the sheet does, and keep each "source" under 200 characters. Regions are in page points read off the grid: x and y of the top-left corner, then w and h.`;

const REGION_SCHEMA = {
  type: "object",
  description: "Where it is written, in page points.",
  properties: {
    x: { type: "number" },
    y: { type: "number" },
    w: { type: "number" },
    h: { type: "number" },
  },
  required: ["x", "y", "w", "h"],
};

const ITEM_SCHEMA = {
  type: "object",
  properties: {
    source: { type: "string", description: "What the sheet says, in its own words." },
    quantity: { type: "number", description: "Pieces written on the sheet; omit when none is." },
    region: REGION_SCHEMA,
  },
  required: ["source"],
};

const READING_TOOL = {
  name: READING_TOOL_NAME,
  description:
    "Record everything read on this sheet: the title block, the legend, every schedule row and every callout, or why the sheet is out of scope. Call it exactly once.",
  input_schema: {
    type: "object",
    properties: {
      title_block: {
        type: "object",
        properties: {
          sheet_name: { type: "string" },
          discipline: { type: "string" },
          scale: { type: "string", description: "The scale exactly as written on the sheet." },
        },
      },
      legend: {
        type: "array",
        items: {
          type: "object",
          properties: { symbol: { type: "string" }, meaning: { type: "string" } },
          required: ["symbol", "meaning"],
        },
      },
      schedule_rows: { type: "array", items: ITEM_SCHEMA },
      callouts: { type: "array", items: ITEM_SCHEMA },
      out_of_scope: {
        type: "object",
        properties: { reason: { type: "string" } },
        required: ["reason"],
      },
    },
    required: ["legend", "schedule_rows", "callouts"],
  },
};

export interface ReadingPageInput {
  drawingName: string;
  /** 0-based page of the drawing's PDF. */
  page: number;
  width: number;
  height: number;
  /** The page's selectable text with positions, as the editor extracted it; may be empty. */
  text: string;
}

export interface ReadingTileInput {
  region: ServerReadingRegion;
  mediaType: string;
  /** The picture, base64. */
  data: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The Messages API request for one page, before the company's policy is
 * applied to it (`sanitizeAnthropicRequestBody` sets the model, the output
 * limit and the effort).
 *
 * The tool choice is "auto" with the instruction to call the tool, not a
 * forced one: models that always think refuse a forced tool choice. A reply
 * with no tool call is read as a failed attempt (`interpretReadingResponse`).
 */
export function buildReadingRequest(
  page: ReadingPageInput,
  tiles: readonly ReadingTileInput[]
): Record<string, unknown> {
  const content: Record<string, unknown>[] = [
    {
      type: "text",
      text: `Sheet: ${page.drawingName}, page ${page.page + 1}. The page is ${r1(page.width)} × ${r1(page.height)} points. ${tiles.length} ${tiles.length === 1 ? "picture follows" : "pictures follow"}.`,
    },
  ];
  tiles.forEach((tile, i) => {
    const { x, y, w, h } = tile.region;
    content.push(
      {
        type: "text",
        text: `Picture ${i + 1} of ${tiles.length}: region x ${r1(x)}, y ${r1(y)}, w ${r1(w)}, h ${r1(h)} (page points).`,
      },
      { type: "image", source: { type: "base64", media_type: tile.mediaType, data: tile.data } }
    );
  });
  content.push({
    type: "text",
    text: page.text
      ? `Selectable text of the page, one run per line as "text @ x,y" (centre of the run, page points):\n${page.text}`
      : "This page has no selectable text (outlined text or a scan): read it from the pictures.",
  });
  content.push({
    type: "text",
    text: `Now call ${READING_TOOL_NAME} once with everything you read on this sheet.`,
  });
  return {
    system: READING_SYSTEM,
    tools: [READING_TOOL],
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
    messages: [{ role: "user", content }],
  };
}

/** How one model call ended for its page. The errors are in pt-BR: the editor shows them. */
export type ReadingCallOutcome =
  | { kind: "done"; extraction: ServerReadingExtraction }
  /** Worth another call: the service was busy, or the model did not call the tool. */
  | { kind: "retry"; error: string }
  /** Another call would end the same way. */
  | { kind: "failed"; error: string };

/** What a response of the Messages API means for the page. */
export function interpretReadingResponse(
  status: number,
  body: unknown,
  page: { w: number; h: number }
): ReadingCallOutcome {
  if (status !== 200) {
    const error = `O modelo respondeu com erro (HTTP ${status}).`;
    const again = status === 408 || status === 409 || status === 429 || status >= 500;
    return again ? { kind: "retry", error } : { kind: "failed", error };
  }
  const message =
    body !== null && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (message.stop_reason === "refusal") {
    return { kind: "failed", error: "O modelo se recusou a ler esta página." };
  }
  // an answer cut by the output limit carries a tool input that stops midway
  if (message.stop_reason === "max_tokens") {
    return {
      kind: "failed",
      error: "A leitura desta página passou do máximo de tokens por turno.",
    };
  }
  const blocks = Array.isArray(message.content) ? message.content : [];
  for (const block of blocks) {
    if (block === null || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b.type !== "tool_use" || b.name !== READING_TOOL_NAME) continue;
    const extraction = normalizeServerReadingExtraction(b.input, page);
    if (extraction) return { kind: "done", extraction };
  }
  return { kind: "retry", error: "O modelo não devolveu a leitura da página no formato pedido." };
}

/** Bytes as base64, in pieces: a picture is too long for one `String.fromCharCode` call. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}
