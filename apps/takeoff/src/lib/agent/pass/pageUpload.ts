/**
 * Sending the pages of a takeoff to the pass for the reading run on the server: each page's
 * pictures are rendered (the render `view_page` uses), stored through the backend's upload URLs
 * and registered with the pass, one page at a time, so only one page's pictures are in memory.
 *
 * Everything sent is bounded (pictures per page, bytes per picture and per page; the pages per
 * pass and the text are bounded in readingPages.ts), and the backend checks the same bounds
 * again. What does not fit, or does not arrive, ends the upload with the reason
 * (`ReadingNotSent`): the caller then reads in the browser.
 *
 * The backend calls are injected (`ReadingApi`), so this is tested with no server.
 */
import {
  SERVER_READING_MAX_PAGE_BYTES,
  SERVER_READING_MAX_TILE_BYTES,
  type ServerReadingMerge,
} from "@rlpapp/shared/takeoff/agentServerReading";
import type { Region } from "../context";
import { pageTextLines, type ReadingPage, readableTile, TILE_PX } from "./readingPages";
import { PassAbortedError, type ServerPass } from "./serverDriver";
import type { WatchPass } from "./watch";

/** One picture as it is registered: the stored file, what it shows and the proof it is ours. */
export interface RegisteredTile {
  storageId: string;
  region: Region;
  bytes: number;
  /** SHA-256 of the picture's bytes, hex: the backend only takes a file described byte for byte. */
  sha256: string;
}

export interface RegisteredPage {
  passId: string;
  index: number;
  drawingKey: string;
  drawingName: string;
  /** 0-based. */
  page: number;
  width: number;
  height: number;
  tiles: RegisteredTile[];
  text: string;
}

/** The backend's side of the reading on the server (`takeoffAgentReading` in the backend). */
export interface ReadingApi {
  get(passId: string): Promise<ServerPass>;
  /** Follow the pass through the host's subscription; absent where there is none. */
  watch?: WatchPass;
  uploadUrls(passId: string, count: number): Promise<string[]>;
  /** Store one picture at an upload URL; returns its storage id. */
  upload(url: string, bytes: Uint8Array, mimeType: string, signal?: AbortSignal): Promise<string>;
  registerPage(page: RegisteredPage): Promise<{ ok: true } | { ok: false; message: string }>;
  /** Every page is registered: the pass reads them. */
  reportPages(passId: string): Promise<unknown>;
  /** The pages will not be sent: the pass reads in the browser, and what was sent is deleted. */
  skip(passId: string, reason: string): Promise<unknown>;
  /** What the server read, merged into inventory entries and a note. */
  result(passId: string): Promise<ServerReadingMerge>;
}

/** The pages were not sent, or not all of them; the message says why, for the user (pt-BR). */
export class ReadingNotSent extends Error {}

/** Pictures of one page stored at the same time. */
const PARALLEL_UPLOADS = 4;

const fromBase64 = (data: string): Uint8Array =>
  Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

interface Picture {
  region: Region;
  bytes: Uint8Array;
  mimeType: string;
}

/** The pictures of one page, rendered one after the other and checked against the bounds. */
async function renderPage(page: ReadingPage, stopIfAborted: () => void): Promise<Picture[]> {
  const where = `a página ${page.page + 1} de ${page.drawing.name}`;
  const pictures: Picture[] = [];
  let total = 0;
  for (const tile of page.tiles) {
    stopIfAborted();
    // the sheet as it was issued: the takeoff's markings are not part of what it asks for
    const view = await page.doc.view(page.page, tile, {
      maxPx: TILE_PX,
      grid: true,
      markings: false,
    });
    if (!readableTile(view.pxPerPt)) {
      throw new ReadingNotSent(`${where} não ficou legível nas imagens`);
    }
    const bytes = fromBase64(view.png);
    total += bytes.length;
    if (bytes.length > SERVER_READING_MAX_TILE_BYTES || total > SERVER_READING_MAX_PAGE_BYTES) {
      throw new ReadingNotSent(`as imagens d${where} passam do limite da leitura no servidor`);
    }
    pictures.push({ region: view.region, bytes, mimeType: view.mimeType ?? "image/png" });
  }
  return pictures;
}

/**
 * Render, store and register every page, in order. `onProgress` gets how many pages are with
 * the pass after each one. Throws `PassAbortedError` when the user stops, and `ReadingNotSent`
 * when a page does not fit the bounds, a picture does not arrive or the pass refuses a page.
 */
export async function uploadReadingPages(
  api: ReadingApi,
  passId: string,
  pages: readonly ReadingPage[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<void> {
  const stopIfAborted = () => {
    if (opts.signal?.aborted) throw new PassAbortedError("stopped");
  };
  opts.onProgress?.(0, pages.length);
  for (const [done, page] of pages.entries()) {
    const pictures = await renderPage(page, stopIfAborted);
    const text = pageTextLines(await page.doc.text(page.page).catch(() => []));
    stopIfAborted();
    let registered: Awaited<ReturnType<ReadingApi["registerPage"]>>;
    try {
      const urls = await api.uploadUrls(passId, pictures.length);
      const tiles: RegisteredTile[] = [];
      for (let i = 0; i < pictures.length; i += PARALLEL_UPLOADS) {
        stopIfAborted();
        const group = pictures.slice(i, i + PARALLEL_UPLOADS);
        tiles.push(
          ...(await Promise.all(
            group.map(async (picture, k) => ({
              storageId: await api.upload(
                urls[i + k],
                picture.bytes,
                picture.mimeType,
                opts.signal,
              ),
              region: picture.region,
              bytes: picture.bytes.length,
              sha256: await sha256Hex(picture.bytes),
            })),
          )),
        );
      }
      stopIfAborted();
      registered = await api.registerPage({
        passId,
        index: page.index,
        drawingKey: page.drawing.id,
        drawingName: page.drawing.name,
        page: page.page,
        width: page.size.w,
        height: page.size.h,
        tiles,
        text,
      });
    } catch (e) {
      // Stop ends the fetch in flight too: that is the user's doing, not a failed upload
      stopIfAborted();
      if (e instanceof PassAbortedError) throw e;
      throw new ReadingNotSent(`o envio da página ${page.page + 1} de ${page.drawing.name} falhou`);
    }
    if (!registered.ok) throw new ReadingNotSent(registered.message);
    opts.onProgress?.(done + 1, pages.length);
  }
}
