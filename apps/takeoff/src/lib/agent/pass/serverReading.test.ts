import {
  SERVER_READING_MAX_TILE_BYTES,
  type ServerReadingMerge,
} from "@rlpapp/shared/takeoff/agentServerReading";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type FakeDoc, fakeApp, textRun } from "../testContext";
import { ToolError } from "../toolTypes";
import { passStep, saveHandoff, startPass, updateInventory } from "../workflow";
import type { ReadingApi, RegisteredPage } from "./pageUpload";
import { PassAbortedError, PassServerError, type ServerPass } from "./serverDriver";
import { readOnServer, wantsServerReading } from "./serverReading";
import { giveUpServerReading } from "./serverReadingApply";

type Reading = NonNullable<ServerPass["reading"]>;

const readingOf = (status: Reading["status"], message: string | null = null): Reading => ({
  status,
  pages: 0,
  done: 0,
  failed: 0,
  message,
});

/**
 * The backend's side of the reading, reduced to what each test needs: a pass that waits for the
 * pages, and what it becomes once they are reported (`after`), given by the test.
 */
function stubApi(
  opts: {
    reading?: Reading | null;
    /** The pass as each later read shows it, in order; the last one repeats. */
    after?: Partial<ServerPass>[];
    result?: Partial<ServerReadingMerge>;
    upload?: ReadingApi["upload"];
    registerPage?: ReadingApi["registerPage"];
  } = {},
) {
  const calls: string[] = [];
  const pages: RegisteredPage[] = [];
  const uploads: { url: string; bytes: number; mimeType: string }[] = [];
  let pass: ServerPass = {
    id: "pass1",
    status: "running",
    instruction: null,
    expects: "readingPages",
    errorMessage: null,
    reading: opts.reading === undefined ? readingOf("uploading") : opts.reading,
  };
  const after = [...(opts.after ?? [{ expects: "takeoffState", reading: readingOf("ready") }])];
  let reported = false;
  const api: ReadingApi = {
    async get() {
      if (reported && after.length > 0) {
        pass = { ...pass, ...(after.length > 1 ? after.shift() : after[0]) };
      }
      return pass;
    },
    async uploadUrls(_id, count) {
      return Array.from({ length: count }, (_, i) => `url:${uploads.length + i}`);
    },
    upload:
      opts.upload ??
      (async (url, bytes, mimeType) => {
        uploads.push({ url, bytes: bytes.length, mimeType });
        return `file:${url}`;
      }),
    registerPage:
      opts.registerPage ??
      (async (page) => {
        pages.push(page);
        return { ok: true };
      }),
    async reportPages() {
      calls.push("pages");
      reported = true;
    },
    async skip(_id, reason) {
      calls.push(`skip:${reason}`);
      pass = { ...pass, expects: "takeoffState", reading: readingOf("skipped", reason) };
    },
    async result() {
      calls.push("result");
      return {
        entries: pages.slice(0, 1).map((p) => ({
          source: "Quadro: grelha",
          quantity: 2,
          origin: { drawingKey: p.drawingKey, page: p.page },
          alsoOn: [],
        })),
        dropped: 0,
        notes: "Escala 1:50.",
        read: pages.map(({ drawingKey, drawingName, page }) => ({ drawingKey, drawingName, page })),
        outOfScope: [],
        failed: [],
        ...opts.result,
      };
    },
  };
  return { api, calls, pages, uploads };
}

const noSleep = async () => {};
const run = (
  app: ReturnType<typeof fakeApp>,
  api: ReadingApi,
  over: Partial<Parameters<typeof readOnServer>[0]> = {},
) => readOnServer({ api, passId: "pass1", ctx: app.ctx, sleep: noSleep, now: () => 5, ...over });

describe("whether a pass asks for the reading on the server", () => {
  const fresh = () => startPass(fakeApp().project());

  it("asks only with the setting on and a reading that has not begun", () => {
    expect(wantsServerReading(fresh(), true)).toBe(true);
    expect(wantsServerReading(fresh(), false)).toBe(false);
    expect(wantsServerReading({ ...fresh(), drawings: [] }, true)).toBe(false);
  });

  it("leaves in the browser a reading that began there, and one the server was tried for", () => {
    const begun = updateInventory(fresh(), [{ source: "Quadro: grelha" }]).project;
    expect(wantsServerReading(begun, true)).toBe(false);
    expect(wantsServerReading(giveUpServerReading(fresh(), 1), true)).toBe(false);
    // and a pass past its reading has nothing to ask
    const closed = saveHandoff(begun, "reading", "Escala 1:50.");
    expect(passStep(closed)).toMatchObject({ phase: "planning" });
    expect(wantsServerReading(closed, true)).toBe(false);
  });
});

describe("the editor's side of the reading on the server", () => {
  afterEach(() => vi.useRealTimers());

  it("sends each page's pictures with their proof and the page's text, then hands them over", async () => {
    const doc: FakeDoc = { text: [textRun("SS-05", 100, 120), textRun("ESCALA 1:50", 900, 40)] };
    const app = fakeApp({ doc });
    const { api, calls, pages, uploads } = stubApi();
    expect(await run(app, api)).toEqual({
      kind: "applied",
      read: 1,
      unread: 0,
      entries: 1,
      closed: true,
    });
    expect(calls).toEqual(["pages", "result"]);
    expect(pages).toHaveLength(1);
    const [page] = pages;
    expect(page).toMatchObject({
      passId: "pass1",
      index: 0,
      drawingKey: "d1",
      drawingName: "planta.pdf",
      page: 0,
      width: 1000,
      height: 800,
      text: "ESCALA 1:50 @ 900,40\nSS-05 @ 100,120",
    });
    expect(page.tiles).toHaveLength(4);
    // the stand-in picture is the two bytes of "PNG" in base64
    expect(uploads.map((u) => [u.bytes, u.mimeType])).toEqual(Array(4).fill([2, "image/png"]));
    const picture = Uint8Array.from(atob("PNG"), (c) => c.charCodeAt(0));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", picture));
    const sha256 = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    for (const [i, tile] of page.tiles.entries()) {
      expect(tile.storageId).toBe(`file:url:${i}`);
      expect(tile.bytes).toBe(2);
      expect(tile.sha256).toBe(sha256);
      expect(tile.region).toEqual(app.views[i].region);
    }
    // the sheet as issued: the grid to point with, and none of the takeoff's markings
    expect(app.views.every((v) => v.opts.grid && !v.opts.markings)).toBe(true);
  });

  it("goes on with a reading that was ready when the page was reloaded", async () => {
    const app = fakeApp();
    const { api, calls } = stubApi({
      reading: readingOf("ready"),
      result: {
        entries: [{ source: "Quadro: grelha", origin: { drawingKey: "d1", page: 0 }, alsoOn: [] }],
        read: [{ drawingKey: "d1", drawingName: "planta.pdf", page: 0 }],
      },
    });
    expect(await run(app, api)).toMatchObject({ kind: "applied", read: 1, closed: true });
    // nothing is sent again
    expect(calls).toEqual(["result"]);
    expect(app.views).toEqual([]);
  });

  it("does nothing for a pass that reads in the browser", async () => {
    for (const reading of [null, readingOf("skipped", "antes")]) {
      const app = fakeApp();
      const { api, calls } = stubApi({ reading });
      expect(await run(app, api)).toEqual({ kind: "not_asked" });
      expect(calls).toEqual([]);
      expect(app.commits).toBe(0);
    }
  });

  it("falls back, saying why, when a picture does not arrive", async () => {
    const app = fakeApp();
    const { api, calls } = stubApi({
      upload: async () => {
        throw new Error("network");
      },
    });
    expect(await run(app, api)).toEqual({
      kind: "not_used",
      reason: "o envio da página 1 de planta.pdf falhou",
    });
    // the pass is told, so it deletes what was sent and reads in the browser
    expect(calls).toEqual(["skip:o envio da página 1 de planta.pdf falhou"]);
    expect(app.project().aiWorkflow).toBeUndefined();
  });

  it("falls back when the pass refuses a page", async () => {
    const app = fakeApp();
    const { api, calls } = stubApi({
      registerPage: async () => ({
        ok: false,
        message: "As imagens desta página passam do limite da leitura no servidor.",
      }),
    });
    expect(await run(app, api)).toEqual({
      kind: "not_used",
      reason: "as imagens desta página passam do limite da leitura no servidor",
    });
    expect(calls).toHaveLength(1);
  });

  it("falls back when a picture is over the bytes a picture may have, or is not readable", async () => {
    const heavy = fakeApp();
    const view = (await heavy.ctx.doc(heavy.project().drawings[0])).view;
    const big = btoa("x".repeat(SERVER_READING_MAX_TILE_BYTES + 1));
    const overweight = stubApi();
    const outcome = await readOnServer({
      api: overweight.api,
      passId: "pass1",
      ctx: {
        ...heavy.ctx,
        doc: async (drawing) => ({
          ...(await heavy.ctx.doc(drawing)),
          view: async (...args) => ({ ...(await view(...args)), png: big }),
        }),
      },
    });
    expect(outcome).toEqual({
      kind: "not_used",
      reason: "as imagens da página 1 de planta.pdf passam do limite da leitura no servidor",
    });
    expect(overweight.uploads).toEqual([]);

    const blurred = stubApi();
    const blurry = await readOnServer({
      api: blurred.api,
      passId: "pass1",
      ctx: {
        ...heavy.ctx,
        doc: async (drawing) => ({
          ...(await heavy.ctx.doc(drawing)),
          view: async (...args) => ({ ...(await view(...args)), pxPerPt: 1.2 }),
        }),
      },
    });
    expect(blurry).toMatchObject({ kind: "not_used" });
    expect(blurred.pages).toEqual([]);
  });

  it("falls back when a drawing's PDF does not open", async () => {
    const app = fakeApp();
    const { api, calls } = stubApi();
    const outcome = await readOnServer({
      api,
      passId: "pass1",
      ctx: {
        ...app.ctx,
        doc: async () => {
          throw new ToolError("Could not open the PDF");
        },
      },
    });
    expect(outcome).toEqual({ kind: "not_used", reason: "não foi possível abrir planta.pdf" });
    expect(calls).toEqual(["skip:não foi possível abrir planta.pdf"]);
  });

  it("waits while the server reads, then applies; a reading that read nothing is given up on", async () => {
    const app = fakeApp();
    const reading = stubApi({
      after: [
        { expects: null, reading: readingOf("running") },
        { expects: null, reading: readingOf("running") },
        { expects: "takeoffState", reading: readingOf("ready") },
      ],
    });
    expect(await run(app, reading.api)).toMatchObject({ kind: "applied", closed: true });

    const refusedApp = fakeApp();
    const refused = stubApi({
      after: [
        {
          expects: "takeoffState",
          reading: readingOf("failed", "O agente de IA está desativado pela empresa."),
        },
      ],
    });
    expect(await run(refusedApp, refused.api)).toEqual({
      kind: "not_used",
      reason: "o agente de IA está desativado pela empresa",
    });
    expect(refused.calls).toEqual(["pages"]);
    expect(refusedApp.project().aiWorkflow).toEqual({
      inventory: [],
      serverReading: { at: 5, read: 0, unread: [] },
    });
  });

  it("follows the pass through the host's subscription when there is one", async () => {
    const app = fakeApp();
    const { api } = stubApi();
    const subscribed: string[] = [];
    api.watch = (passId, onChange) => {
      subscribed.push(passId);
      setTimeout(() => void api.get(passId).then(onChange), 0);
      return () => subscribed.push("ended");
    };
    expect(await run(app, api)).toMatchObject({ kind: "applied" });
    expect(subscribed).toEqual(["pass1", "ended"]);
  });

  it("ends the pass, and does not ask again, when the server does not finish in time", async () => {
    const app = fakeApp();
    const { api } = stubApi({ after: [{ expects: null, reading: readingOf("running") }] });
    await expect(run(app, api, { timeoutMs: 9000 })).rejects.toBeInstanceOf(PassServerError);
    expect(app.project().aiWorkflow?.serverReading).toEqual({ at: 5, read: 0, unread: [] });
    expect(wantsServerReading(app.project(), true)).toBe(false);
  });

  it("ends with the pass when it was ended elsewhere while the server read", async () => {
    const app = fakeApp();
    const { api } = stubApi({
      after: [{ status: "canceled", expects: null, reading: readingOf("failed") }],
    });
    // the reading ended with the pass: nothing to apply, the next pass reads in the browser
    expect(await run(app, api)).toMatchObject({ kind: "not_used" });

    const failedApp = fakeApp();
    const failed = stubApi({
      after: [
        { status: "error", errorMessage: "boom", expects: null, reading: readingOf("running") },
      ],
    });
    await expect(run(failedApp, failed.api)).rejects.toThrow("A passada falhou no servidor: boom");
  });

  it("stops while the server reads, and applies nothing to another takeoff", async () => {
    const app = fakeApp();
    const stop = new AbortController();
    const { api, calls } = stubApi({ after: [{ expects: null, reading: readingOf("running") }] });
    const waiting = run(app, api, {
      signal: stop.signal,
      sleep: () => new Promise<void>(() => {}),
    });
    await vi.waitFor(() => expect(calls).toEqual(["pages"]));
    stop.abort();
    await expect(waiting).rejects.toBeInstanceOf(PassAbortedError);
    expect(app.project().aiWorkflow).toBeUndefined();

    // another takeoff was opened while the server read: its reading is not this takeoff's
    const other = fakeApp();
    let same = true;
    const moved = stubApi();
    const result = moved.api.result;
    moved.api.result = async (id) => {
      same = false;
      return result(id);
    };
    await expect(run(other, moved.api, { sameTakeoff: () => same })).rejects.toBeInstanceOf(
      PassAbortedError,
    );
    expect(other.project().aiWorkflow).toBeUndefined();
  });

  it("gives up on no other takeoff when the server does not finish in time", async () => {
    // another takeoff was opened while the server read, and the reading never ended: the one
    // open now is not marked as given up on (which would also start a pass on it)
    const other = fakeApp();
    let same = true;
    const { api } = stubApi({ after: [{ expects: null, reading: readingOf("running") }] });
    const waiting = run(other, api, {
      timeoutMs: 9000,
      sameTakeoff: () => same,
      sleep: async () => {
        same = false;
      },
    });
    await expect(waiting).rejects.toBeInstanceOf(PassAbortedError);
    expect(other.project().aiWorkflow).toBeUndefined();
  });
});
