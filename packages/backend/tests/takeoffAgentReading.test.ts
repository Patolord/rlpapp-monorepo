import { createHash } from "node:crypto";
import workflowTest from "@convex-dev/workflow/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DEFAULT_TAKEOFF_AGENT_SETTINGS,
  estimateAgentCallCostMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import type { TakeoffPassState } from "@rlpapp/shared/takeoff/agentPass";
import {
  SERVER_READING_MAX_ATTEMPTS,
  SERVER_READING_MAX_TILES_PER_PAGE,
} from "@rlpapp/shared/takeoff/agentServerReading";
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { PICTURE_TTL_MS } from "../convex/model/procurement/takeoffAgentReadingPictures";
import {
  buildReadingRequest,
  interpretReadingResponse,
  READING_TOOL_NAME,
} from "../convex/model/procurement/takeoffAgentReadingPrompt";
import { setup, withUser } from "./helpers";

const PAGE = { w: 1000, h: 800 };

/** A Messages API answer that calls the extraction tool. */
const toolAnswer = (input: unknown, usage = { input_tokens: 20_000, output_tokens: 3_000 }) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  content: [
    { type: "text", text: "Lido." },
    { type: "tool_use", id: "tu_1", name: READING_TOOL_NAME, input },
  ],
  stop_reason: "tool_use",
  usage,
});

const sheet = (n: number) => ({
  title_block: { sheet_name: `AC-0${n}`, discipline: "Ar condicionado", scale: "1:50" },
  legend: [{ symbol: "GR", meaning: "grelha de retorno" }],
  schedule_rows: [{ source: "SS-05 split 12.000 BTU", quantity: 3 }],
  callouts: [{ source: `grelha 50x30 pág ${n}`, region: { x: 10, y: 20, w: 100, h: 30 } }],
});

describe("the page call", () => {
  test("the request carries every picture with its region, the text and one tool", () => {
    const request = buildReadingRequest(
      { drawingName: "planta.pdf", page: 2, width: 1000, height: 800, text: "SS-05 @ 10,20" },
      [
        { region: { x: 0, y: 0, w: 500, h: 400 }, mediaType: "image/webp", data: "AAAA" },
        { region: { x: 464, y: 0, w: 536, h: 400 }, mediaType: "image/png", data: "BBBB" },
      ]
    ) as {
      tools: { name: string }[];
      tool_choice: unknown;
      messages: { role: string; content: Record<string, unknown>[] }[];
    };
    expect(request.tools.map((t) => t.name)).toEqual([READING_TOOL_NAME]);
    // not forced: models that always think refuse a forced tool choice
    expect(request.tool_choice).toEqual({ type: "auto", disable_parallel_tool_use: true });
    const content = request.messages[0].content;
    expect(content.filter((b) => b.type === "image")).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/webp", data: "AAAA" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "BBBB" } },
    ]);
    const text = content.filter((b) => b.type === "text").map((b) => String(b.text));
    expect(text[0]).toContain("planta.pdf, page 3");
    expect(text[1]).toBe("Picture 1 of 2: region x 0, y 0, w 500, h 400 (page points).");
    expect(text.some((t) => t.includes("SS-05 @ 10,20"))).toBe(true);
  });

  test("a response is a reading, a reason to call again, or a page given up on", () => {
    expect(interpretReadingResponse(200, toolAnswer(sheet(1)), PAGE)).toMatchObject({
      kind: "done",
      extraction: { titleBlock: { scale: "1:50" }, scheduleRows: [{ quantity: 3 }] },
    });
    // the service is busy: worth another call
    for (const status of [429, 500, 529]) {
      expect(interpretReadingResponse(status, null, PAGE).kind).toBe("retry");
    }
    // the request itself is refused: another call ends the same way
    for (const status of [400, 401, 403, 413]) {
      expect(interpretReadingResponse(status, null, PAGE).kind).toBe("failed");
    }
    // the model answered in prose
    expect(
      interpretReadingResponse(
        200,
        { content: [{ type: "text", text: "A prancha mostra..." }], stop_reason: "end_turn" },
        PAGE
      ).kind
    ).toBe("retry");
    // an answer cut by the output limit is not trusted, tool call or not
    expect(
      interpretReadingResponse(200, { ...toolAnswer(sheet(1)), stop_reason: "max_tokens" }, PAGE)
        .kind
    ).toBe("failed");
    expect(
      interpretReadingResponse(200, { content: [], stop_reason: "refusal" }, PAGE).kind
    ).toBe("failed");
  });
});

describe("takeoffAgentReading", () => {
  // see takeoffAgentPass.test.ts: the workflow component swaps `process` while a handler runs
  const realProcess = globalThis.process;
  const processDescriptor = Object.getOwnPropertyDescriptor(globalThis, "process");
  const originalKey = process.env.ANTHROPIC_API_KEY;
  const originalBase = process.env.ANTHROPIC_BASE_URL;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "debug").mockImplementation(() => undefined);
    Object.defineProperty(globalThis, "process", {
      configurable: true,
      get: () => realProcess,
      set: () => undefined,
    });
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
    delete process.env.ANTHROPIC_BASE_URL;
  });
  afterEach(() => {
    if (processDescriptor) Object.defineProperty(globalThis, "process", processDescriptor);
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalKey;
    if (originalBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = originalBase;
  });

  const ON = { ...DEFAULT_TAKEOFF_AGENT_SETTINGS, enabled: true, serverReading: true };

  async function seed(settings: typeof ON | typeof DEFAULT_TAKEOFF_AGENT_SETTINGS = ON) {
    const t = setup();
    workflowTest.register(t);
    const asAdmin = await withUser(t, { clerkId: "admin_1", name: "Admin", roles: ["admin"] });
    const asAna = await withUser(t, { clerkId: "est_1", name: "Ana", roles: ["takeoff"] });
    const asBia = await withUser(t, { clerkId: "est_2", name: "Bia", roles: ["takeoff"] });
    await asAdmin.mutation(api.takeoffAgent.saveSettings, settings);
    const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers());
    let tiles = 0;
    /** A picture in storage, as the editor's upload leaves it, with what registers it. */
    const putTile = async (type = "image/webp") => {
      const bytes = `tile-${++tiles}`;
      const blob = new Blob([bytes], { type });
      const storageId = await t.run(async (ctx) => {
        const id = await ctx.storage.store(blob);
        // convex-test's store keeps no content type; an upload URL does
        await (
          ctx.db as unknown as {
            patch(table: string, id: string, value: Record<string, unknown>): Promise<void>;
          }
        ).patch("_storage", id, { contentType: type });
        return id;
      });
      return {
        storageId,
        bytes: blob.size,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        region: { x: 0, y: 0, w: 500, h: 400 },
      };
    };
    const stored = (storageId: Id<"_storage">) =>
      t.run(async (ctx) => (await ctx.db.system.get("_storage", storageId)) !== null);
    const pages = (passId: Id<"takeoffAgentPasses">) =>
      t.run(async (ctx) =>
        ctx.db
          .query("takeoffAgentPassPages")
          .withIndex("by_passId_and_index", (q) => q.eq("passId", passId))
          .collect()
      );
    return { t, asAdmin, asAna, asBia, settle, putTile, stored, pages };
  }

  type Seed = Awaited<ReturnType<typeof seed>>;
  type Client = Seed["asAna"];
  type Tile = Awaited<ReturnType<Seed["putTile"]>>;

  const start = async (as: Client, serverReading = true) =>
    (
      await as.mutation(api.takeoffAgentPass.startPass, {
        takeoffExternalId: "proj-lorena",
        takeoffName: "Obra Lorena",
        serverReading,
      })
    ).passId;
  const view = (as: Client, passId: Id<"takeoffAgentPasses">) =>
    as.query(api.takeoffAgentPass.get, { passId });
  const pageArgs = (passId: Id<"takeoffAgentPasses">, index: number, tiles: Tile[]) => ({
    passId,
    index,
    drawingKey: "d1",
    drawingName: "planta.pdf",
    page: index,
    width: PAGE.w,
    height: PAGE.h,
    tiles,
    text: `SS-05 @ 10,20\npágina ${index + 1} @ 900,780`,
  });
  /** Upload and register `count` pages of two pictures each; returns their pictures. */
  async function upload(s: Seed, as: Client, passId: Id<"takeoffAgentPasses">, count: number) {
    const all: Tile[] = [];
    for (let index = 0; index < count; index++) {
      const tiles = [await s.putTile(), await s.putTile()];
      expect(await as.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, index, tiles)))
        .toEqual({ ok: true });
      all.push(...tiles);
    }
    return all;
  }

  interface ModelCall {
    url: string;
    headers: Record<string, string>;
    body: {
      model: string;
      max_tokens: number;
      output_config?: { effort?: string };
      messages: { content: { type: string; text?: string }[] }[];
    };
    /** 1-based page the call is for, read off the request. */
    page: number;
  }
  /** The Anthropic upstream replaced by a fake, as the proxy's tests do. */
  function fakeModel(reply: (call: ModelCall, n: number) => Response | Promise<Response>) {
    const calls: ModelCall[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init?.body)) as ModelCall["body"];
      const first = body.messages[0].content[0].text ?? "";
      const call: ModelCall = {
        url: String(url),
        headers: init?.headers as Record<string, string>,
        body,
        page: Number(/page (\d+)\./.exec(first)?.[1] ?? 0),
      };
      calls.push(call);
      return await reply(call, calls.length);
    });
    return calls;
  }
  const ok = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const httpError = (status: number) =>
    new Response(JSON.stringify({ type: "error", error: { type: "x", message: "no" } }), {
      status,
      headers: { "content-type": "application/json" },
    });

  const readingState: TakeoffPassState = {
    kind: "phase",
    phase: "reading",
    missing: ["The inventory is empty"],
  };

  test("the setting is saved, audited and told to the editor; off by default", async () => {
    const s = await seed({ ...DEFAULT_TAKEOFF_AGENT_SETTINGS, enabled: true });
    const now = Date.now();
    expect((await s.asAna.query(api.takeoffAgent.getStatus, { now })).serverReading).toBe(false);
    const off = await s.t.run(async (ctx) => ctx.db.query("takeoffSettings").collect());
    expect("serverReading" in off[0]).toBe(false);

    await s.asAdmin.mutation(api.takeoffAgent.saveSettings, ON);
    expect((await s.asAna.query(api.takeoffAgent.getStatus, { now })).serverReading).toBe(true);
    const audit = await s.t.run(async (ctx) => ctx.db.query("auditLogs").collect());
    expect(audit.at(-1)?.details).toContain("leitura no servidor");
    // only who edits the company's settings turns it on
    await expect(s.asAna.mutation(api.takeoffAgent.saveSettings, ON)).rejects.toThrow();
  });

  test("a pass asks for the server reading only with the company's setting on", async () => {
    const off = await seed({ ...DEFAULT_TAKEOFF_AGENT_SETTINGS, enabled: true });
    const plain = await start(off.asAna, true);
    expect(await view(off.asAna, plain)).toMatchObject({ expects: "takeoffState", reading: null });

    const on = await seed();
    // the editor did not ask: nothing changes
    const notAsked = await start(on.asAna, false);
    expect(await view(on.asAna, notAsked)).toMatchObject({ expects: "takeoffState", reading: null });
    const passId = await start(on.asAna);
    expect(await view(on.asAna, passId)).toMatchObject({
      expects: "readingPages",
      reading: { status: "uploading", pages: 0, done: 0, failed: 0, message: null },
    });
    // while it waits for the pages it takes nothing else
    await expect(
      on.asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: readingState })
    ).rejects.toThrow(/não espera o estado/);
  });

  test("only the pass's owner registers pages, and only pictures it just uploaded", async () => {
    const s = await seed();
    const passId = await start(s.asAna);
    const tiles = [await s.putTile(), await s.putTile()];

    // another user of the agent
    await expect(
      s.asBia.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, 0, tiles))
    ).rejects.toThrow(/Passada do agente não encontrada/);
    await expect(
      s.asBia.mutation(api.takeoffAgentReading.uploadUrls, { passId, count: 2 })
    ).rejects.toThrow(/Passada do agente não encontrada/);
    await expect(s.asBia.query(api.takeoffAgentReading.result, { passId })).rejects.toThrow(
      /Passada do agente não encontrada/
    );
    // a file the caller cannot describe: another checksum, another size, not a picture
    const pdf = await s.putTile("application/pdf");
    for (const forged of [
      [{ ...tiles[0], sha256: "0".repeat(64) }],
      [{ ...tiles[0], bytes: tiles[0].bytes + 1 }],
      [pdf],
      [tiles[0], tiles[0]],
    ]) {
      await expect(
        s.asAna.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, 0, forged))
      ).rejects.toThrow();
    }
    // too many pictures for one page
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.uploadUrls, {
        passId,
        count: SERVER_READING_MAX_TILES_PER_PAGE + 1,
      })
    ).rejects.toThrow(/1 a 24 imagens/);
    // nothing was registered, and nothing a refused call named was deleted
    expect(await s.pages(passId)).toEqual([]);
    expect(await s.stored(tiles[0].storageId)).toBe(true);
    expect(await s.stored(pdf.storageId)).toBe(true);

    expect(
      await s.asAna.mutation(api.takeoffAgentReading.uploadUrls, { passId, count: 2 })
    ).toHaveLength(2);
    expect(
      await s.asAna.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, 0, tiles))
    ).toEqual({ ok: true });
    const [row] = await s.pages(passId);
    expect(row).toMatchObject({ index: 0, page: 0, status: "pending", attempts: 0, stored: true });
    // the checksum is not kept: it only proved the upload
    expect(row.tiles).toEqual(tiles.map(({ sha256: _proof, ...kept }) => kept));

    // the same page again: not kept, and the pictures of the second upload are deleted
    const again = [await s.putTile()];
    expect(
      await s.asAna.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, 0, again))
    ).toMatchObject({ ok: false, message: expect.stringMatching(/já foi enviada/) });
    expect(await s.stored(again[0].storageId)).toBe(false);
    expect(await s.pages(passId)).toHaveLength(1);
  });

  test("reads every page with one call each, files the calls and deletes the pictures", async () => {
    const s = await seed();
    const calls = fakeModel((call) => ok(toolAnswer(sheet(call.page))));
    const passId = await start(s.asAna);
    const tiles = await upload(s, s.asAna, passId, 3);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    expect(await view(s.asAna, passId)).toMatchObject({
      expects: null,
      reading: { status: "running", pages: 3 },
    });
    await s.settle();

    // one call per page, held to the company's policy like a turn through the proxy
    expect(calls.map((c) => c.page).sort()).toEqual([1, 2, 3]);
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/messages");
    expect(calls[0].headers["x-api-key"]).toBe("sk-ant-test-key");
    expect(calls[0].body.model).toBe(DEFAULT_TAKEOFF_AGENT_SETTINGS.model);
    expect(calls[0].body.max_tokens).toBe(DEFAULT_TAKEOFF_AGENT_SETTINGS.maxTokensPerTurn);
    expect(calls[0].body.output_config?.effort).toBe(DEFAULT_TAKEOFF_AGENT_SETTINGS.effort);
    expect(calls[0].body.messages[0].content.filter((b) => b.type === "image")).toHaveLength(2);

    // the pass tells the editor the reading is ready and waits for the takeoff's state
    expect(await view(s.asAna, passId)).toMatchObject({
      status: "running",
      expects: "takeoffState",
      reading: { status: "ready", pages: 3, done: 3, failed: 0, message: null },
    });
    const result = await s.asAna.query(api.takeoffAgentReading.result, { passId });
    expect(result.entries.map((e) => e.source)).toEqual([
      // the schedule repeated on every sheet is one entry
      "Quadro: SS-05 split 12.000 BTU",
      "Chamada: grelha 50x30 pág 1",
      "Chamada: grelha 50x30 pág 2",
      "Chamada: grelha 50x30 pág 3",
    ]);
    expect(result.entries[0]).toMatchObject({ quantity: 3, alsoOn: [1, 2] });
    expect(result.entries[1].origin).toEqual({
      drawingKey: "d1",
      page: 0,
      region: { x: 10, y: 20, w: 100, h: 30 },
    });
    expect(result.read).toHaveLength(3);
    expect(result.failed).toEqual([]);
    expect(result.notes).toContain("escala escrita: 1:50");

    // the ledger: one run of the reading phase under the pass, one call per page, priced
    const cost = estimateAgentCallCostMicroUsd(DEFAULT_TAKEOFF_AGENT_SETTINGS.model, {
      inputTokens: 20_000,
      outputTokens: 3_000,
    });
    const ledger = await s.t.run(async (ctx) => ({
      runs: await ctx.db.query("takeoffAgentRuns").collect(),
      calls: await ctx.db.query("takeoffAgentCalls").collect(),
      usage: await ctx.db.query("takeoffAgentMonthlyUsage").collect(),
    }));
    expect(ledger.runs).toHaveLength(1);
    expect(ledger.runs[0]).toMatchObject({
      passId,
      passPhase: "reading",
      status: "completed",
      turns: 3,
      inFlightCalls: 0,
      costMicroUsd: 3 * cost,
      takeoffExternalId: "proj-lorena",
    });
    expect(ledger.calls).toHaveLength(3);
    expect(ledger.calls.every((c) => c.status === "ok" && c.costMicroUsd === cost)).toBe(true);
    expect(ledger.calls[0]).toMatchObject({ imageCount: 2, toolsCalled: [READING_TOOL_NAME] });
    expect(ledger.calls[0].requestBytes).toBeGreaterThan(0);
    // counted against the monthly budgets, with no reservation left behind
    expect(ledger.usage).toHaveLength(1);
    expect(ledger.usage[0]).toMatchObject({
      runs: 1,
      turns: 3,
      costMicroUsd: 3 * cost,
      inFlightCalls: 0,
    });
    const status = await s.asAna.query(api.takeoffAgent.getStatus, { now: Date.now() });
    expect(status.userUsedMicroUsd).toBe(3 * cost);

    // the pictures and the page text are gone; what was read stays
    for (const tile of tiles) expect(await s.stored(tile.storageId)).toBe(false);
    for (const row of await s.pages(passId)) {
      expect(row).toMatchObject({ status: "done", stored: false, tiles: [], text: "", attempts: 1 });
      expect(row.extraction?.titleBlock?.scale).toBe("1:50");
    }

    // and the pass goes on as any other
    await s.asAna.mutation(api.takeoffAgentPass.reportState, {
      passId,
      state: { kind: "phase", phase: "planning", missing: [] },
    });
    await s.settle();
    expect((await view(s.asAna, passId)).instruction).toEqual({
      seq: 1,
      kind: "run",
      phase: "planning",
      attempt: 1,
    });
  });

  test("a page that fails is called again a bounded number of times, without failing the others", async () => {
    const s = await seed();
    const perPage = new Map<number, number>();
    const calls = fakeModel((call) => {
      const n = (perPage.get(call.page) ?? 0) + 1;
      perPage.set(call.page, n);
      // page 1 reads at once; page 2 is overloaded once; page 3 never answers; page 4 is refused
      if (call.page === 2 && n === 1) return httpError(529);
      if (call.page === 3) return httpError(500);
      if (call.page === 4) return httpError(400);
      return ok(toolAnswer(sheet(call.page)));
    });
    const passId = await start(s.asAna);
    await upload(s, s.asAna, passId, 4);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();

    expect(Object.fromEntries(perPage)).toEqual({
      1: 1,
      2: 2,
      3: SERVER_READING_MAX_ATTEMPTS,
      // a refused request is not sent again
      4: 1,
    });
    const rows = await s.pages(passId);
    expect(rows.map((r) => [r.status, r.attempts])).toEqual([
      ["done", 1],
      ["done", 2],
      ["failed", SERVER_READING_MAX_ATTEMPTS],
      ["failed", 1],
    ]);
    expect(await view(s.asAna, passId)).toMatchObject({
      expects: "takeoffState",
      reading: { status: "ready", pages: 4, done: 2, failed: 2, message: null },
    });
    const result = await s.asAna.query(api.takeoffAgentReading.result, { passId });
    expect(result.read.map((p) => p.page)).toEqual([0, 1]);
    expect(result.failed).toEqual([
      {
        drawingKey: "d1",
        drawingName: "planta.pdf",
        page: 2,
        error: "O modelo respondeu com erro (HTTP 500).",
      },
      {
        drawingKey: "d1",
        drawingName: "planta.pdf",
        page: 3,
        error: "O modelo respondeu com erro (HTTP 400).",
      },
    ]);
    // every call is in the ledger, the failed ones too, and none is left in flight
    const ledger = await s.t.run(async (ctx) => ({
      run: (await ctx.db.query("takeoffAgentRuns").collect())[0],
      calls: await ctx.db.query("takeoffAgentCalls").collect(),
      usage: (await ctx.db.query("takeoffAgentMonthlyUsage").collect())[0],
    }));
    expect(ledger.calls).toHaveLength(calls.length);
    expect(ledger.calls.filter((c) => c.status === "error")).toHaveLength(5);
    expect(ledger.calls.find((c) => c.status === "error")?.errorMessage).toMatch(
      /^Anthropic HTTP \d+/
    );
    expect(ledger.run).toMatchObject({ status: "completed", turns: calls.length, inFlightCalls: 0 });
    expect(ledger.usage.inFlightCalls).toBe(0);
  });

  test("with no page read the reading fails and the pass still goes on", async () => {
    const s = await seed();
    fakeModel(() => httpError(401));
    const passId = await start(s.asAna);
    const tiles = await upload(s, s.asAna, passId, 2);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();
    expect(await view(s.asAna, passId)).toMatchObject({
      status: "running",
      expects: "takeoffState",
      reading: {
        status: "failed",
        done: 0,
        failed: 2,
        message: "O servidor não conseguiu ler nenhuma página.",
      },
    });
    for (const tile of tiles) expect(await s.stored(tile.storageId)).toBe(false);
    const run = await s.t.run(async (ctx) => (await ctx.db.query("takeoffAgentRuns").collect())[0]);
    expect(run.status).toBe("error");
  });

  test("the kill switch and the budgets refuse the reading before any call", async () => {
    const off = await seed();
    const offCalls = fakeModel(() => ok(toolAnswer(sheet(1))));
    const offPass = await start(off.asAna);
    const offTiles = await upload(off, off.asAna, offPass, 2);
    // the company turns the agent off while the pages upload
    await off.asAdmin.mutation(api.takeoffAgent.saveSettings, { ...ON, enabled: false });
    await off.asAna.mutation(api.takeoffAgentReading.reportPages, { passId: offPass });
    await off.settle();
    expect(offCalls).toHaveLength(0);
    expect(await view(off.asAna, offPass)).toMatchObject({
      status: "running",
      expects: "takeoffState",
      reading: {
        status: "failed",
        done: 0,
        failed: 2,
        // the message the proxy gives
        message: "A IA integrada do App Takeoff está desativada nas configurações da empresa.",
      },
    });
    for (const tile of offTiles) expect(await off.stored(tile.storageId)).toBe(false);
    expect(await off.t.run(async (ctx) => ctx.db.query("takeoffAgentRuns").collect())).toEqual([]);

    vi.restoreAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const spent = await seed();
    const spentCalls = fakeModel(() => ok(toolAnswer(sheet(1))));
    await spent.asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...ON,
      monthlyUserBudgetUsdCents: 100,
    });
    // Ana already spent her month
    await spent.asAna.mutation(api.takeoffAgent.startRun, {});
    await spent.t.run(async (ctx) => {
      const row = (await ctx.db.query("takeoffAgentMonthlyUsage").collect())[0];
      await ctx.db.patch("takeoffAgentMonthlyUsage", row._id, { costMicroUsd: 1_000_000 });
    });
    const spentPass = await start(spent.asAna);
    await upload(spent, spent.asAna, spentPass, 1);
    await spent.asAna.mutation(api.takeoffAgentReading.reportPages, { passId: spentPass });
    await spent.settle();
    expect(spentCalls).toHaveLength(0);
    expect((await view(spent.asAna, spentPass)).reading).toMatchObject({
      status: "failed",
      message: "Seu orçamento mensal da IA foi atingido (US$ 1,00).",
    });
  });

  test("a budget that runs out during the reading stops the calls and keeps what was read", async () => {
    const s = await seed();
    // each call costs US$ 0,14; the company has US$ 0,30 for the month
    const calls = fakeModel((call) => ok(toolAnswer(sheet(call.page))));
    await s.asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...ON,
      monthlyCompanyBudgetUsdCents: 30,
    });
    const passId = await start(s.asAna);
    await upload(s, s.asAna, passId, 8);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();

    const pass = await view(s.asAna, passId);
    expect(pass).toMatchObject({ status: "running", expects: "takeoffState" });
    expect(pass.reading).toMatchObject({
      status: "ready",
      pages: 8,
      message: "Orçamento mensal da empresa esgotado (US$ 0,30).",
    });
    // US$ 0,30 pays for three calls at the most, fewer with the reservations of calls in flight
    expect(calls.length).toBeGreaterThanOrEqual(1);
    expect(calls.length).toBeLessThanOrEqual(3);
    expect(pass.reading?.done).toBe(calls.length);
    expect(pass.reading?.failed).toBe(8 - calls.length);
    const rows = await s.pages(passId);
    expect(rows.filter((r) => r.status === "failed").every((r) => /Orçamento mensal/.test(r.error ?? "")))
      .toBe(true);
    // a page the budget refused was never called for
    expect(rows.filter((r) => r.status === "failed").every((r) => r.attempts === 0)).toBe(true);
    const usage = await s.t.run(async (ctx) =>
      (await ctx.db.query("takeoffAgentMonthlyUsage").collect())[0]
    );
    expect(usage).toMatchObject({ turns: calls.length, inFlightCalls: 0 });
  });

  test("the kill switch thrown during the reading stops the calls that are left", async () => {
    const s = await seed();
    const calls = fakeModel(async (call, n) => {
      // the company turns the agent off while the first page is being read
      if (n === 1) {
        await s.asAdmin.mutation(api.takeoffAgent.saveSettings, { ...ON, enabled: false });
      }
      return ok(toolAnswer(sheet(call.page)));
    });
    const passId = await start(s.asAna);
    await upload(s, s.asAna, passId, 6);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();

    const pass = await view(s.asAna, passId);
    // the calls already under way end and are kept; no other is made
    expect(calls.length).toBeLessThan(6);
    expect(pass.reading).toMatchObject({
      status: "ready",
      done: calls.length,
      failed: 6 - calls.length,
      message: "A IA integrada do App Takeoff está desativada nas configurações da empresa.",
    });
    expect(pass.expects).toBe("takeoffState");
  });

  test("the turn limit of the reading phase bounds the calls of the whole reading", async () => {
    const s = await seed();
    const calls = fakeModel((call) => ok(toolAnswer(sheet(call.page))));
    await s.asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...ON,
      phaseOverrides: { reading: { maxTurnsPerRun: 2, model: "claude-sonnet-5-5", effort: "low" } },
    });
    const passId = await start(s.asAna);
    await upload(s, s.asAna, passId, 5);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();
    expect(calls).toHaveLength(2);
    // the reading phase's own model and effort
    expect(calls[0].body.model).toBe("claude-sonnet-5-5");
    expect(calls[0].body.output_config?.effort).toBe("low");
    expect((await view(s.asAna, passId)).reading).toMatchObject({
      status: "ready",
      done: 2,
      failed: 3,
      message: "Limite de 2 turnos por execução atingido.",
    });
  });

  test("without the API key no page is called and the reading says why", async () => {
    const s = await seed();
    delete process.env.ANTHROPIC_API_KEY;
    const calls = fakeModel(() => ok(toolAnswer(sheet(1))));
    const passId = await start(s.asAna);
    await upload(s, s.asAna, passId, 2);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    await s.settle();
    expect(calls).toHaveLength(0);
    expect((await view(s.asAna, passId)).reading).toMatchObject({
      status: "failed",
      message: expect.stringMatching(/ANTHROPIC_API_KEY/),
    });
    expect(await s.t.run(async (ctx) => ctx.db.query("takeoffAgentCalls").collect())).toEqual([]);
  });

  test("the pages are reported once, and only when the pass waits for them", async () => {
    const s = await seed();
    fakeModel((call) => ok(toolAnswer(sheet(call.page))));
    // a pass that reads in the browser never takes the event
    const plain = await start(s.asAna, false);
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId: plain })
    ).rejects.toThrow(/não espera as páginas/);
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.skip, { passId: plain, reason: "x" })
    ).rejects.toThrow(/não espera as páginas/);

    const passId = await start(s.asAna);
    // nothing uploaded yet
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId })
    ).rejects.toThrow(/Nenhuma página/);
    await upload(s, s.asAna, passId, 1);
    // not another user's to report
    await expect(
      s.asBia.mutation(api.takeoffAgentReading.reportPages, { passId })
    ).rejects.toThrow(/Passada do agente não encontrada/);
    await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
    // a double click, a retry after a network failure: refused before it reaches the workflow
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId })
    ).rejects.toThrow(/não espera as páginas/);
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.skip, { passId, reason: "x" })
    ).rejects.toThrow(/não espera as páginas/);
    // a page that arrives late is not kept, and its pictures do not stay
    const late = [await s.putTile()];
    expect(
      await s.asAna.mutation(api.takeoffAgentReading.registerPage, pageArgs(passId, 1, late))
    ).toMatchObject({ ok: false });
    expect(await s.stored(late[0].storageId)).toBe(false);
    await s.settle();
    // read once: one run, one call
    expect(await s.t.run(async (ctx) => ctx.db.query("takeoffAgentCalls").collect())).toHaveLength(1);
    await expect(
      s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId })
    ).rejects.toThrow(/não espera as páginas/);
  });

  test("the editor gives the server reading up: the pass reads in the browser", async () => {
    const s = await seed();
    const calls = fakeModel(() => ok(toolAnswer(sheet(1))));
    const passId = await start(s.asAna);
    const tiles = await upload(s, s.asAna, passId, 2);
    await s.asAna.mutation(api.takeoffAgentReading.skip, {
      passId,
      reason: "A prancha 3 passa do limite de imagens por página.",
    });
    expect(await view(s.asAna, passId)).toMatchObject({
      expects: "takeoffState",
      reading: {
        status: "skipped",
        message: "A prancha 3 passa do limite de imagens por página.",
      },
    });
    // the state can be reported at once: the workflow takes the two events in order
    await s.asAna.mutation(api.takeoffAgentPass.reportState, { passId, state: readingState });
    await s.settle();
    expect(calls).toHaveLength(0);
    for (const tile of tiles) expect(await s.stored(tile.storageId)).toBe(false);
    expect((await view(s.asAna, passId)).instruction).toEqual({
      seq: 1,
      kind: "run",
      phase: "reading",
      attempt: 1,
    });
  });

  describe("the pictures leave with the pass, however it ends", () => {
    const gone = async (s: Seed, tiles: Tile[]) => {
      for (const tile of tiles) expect(await s.stored(tile.storageId)).toBe(false);
    };

    test("canceled while the pages upload", async () => {
      const s = await seed();
      const passId = await start(s.asAna);
      const tiles = await upload(s, s.asAna, passId, 8);
      await s.asAna.mutation(api.takeoffAgentPass.cancelPass, { passId });
      await s.settle();
      await gone(s, tiles);
      expect(await view(s.asAna, passId)).toMatchObject({
        status: "canceled",
        reading: { status: "failed", message: "A passada foi encerrada antes do fim da leitura." },
      });
      expect((await s.pages(passId)).every((p) => !p.stored && p.tiles.length === 0)).toBe(true);
    });

    test("replaced by a new pass of the same takeoff", async () => {
      const s = await seed();
      const first = await start(s.asAna);
      const tiles = await upload(s, s.asAna, first, 2);
      const second = await start(s.asAna);
      await s.settle();
      await gone(s, tiles);
      expect((await view(s.asAna, first)).status).toBe("canceled");
      expect(await view(s.asAna, second)).toMatchObject({ expects: "readingPages" });
    });

    test("canceled while the pages are read: the calls stop and the run is closed", async () => {
      const s = await seed();
      const calls = fakeModel((call) => ok(toolAnswer(sheet(call.page))));
      const passId = await start(s.asAna);
      const tiles = await upload(s, s.asAna, passId, 3);
      await s.asAna.mutation(api.takeoffAgentReading.reportPages, { passId });
      // the workflow starts the reading, then the user ends the pass before any page is called
      await s.t.mutation(internal.takeoffAgentReading.begin, { passId });
      await s.asAna.mutation(api.takeoffAgentPass.cancelPass, { passId });
      const [page] = await s.pages(passId);
      expect(
        await s.t.mutation(internal.takeoffAgentReading.authorizeCall, { pageId: page._id })
      ).toEqual({ ok: false, outcome: "failed" });
      await s.settle();
      expect(calls).toHaveLength(0);
      await gone(s, tiles);
      const run = await s.t.run(async (ctx) => (await ctx.db.query("takeoffAgentRuns").collect())[0]);
      expect(run).toMatchObject({ status: "aborted", inFlightCalls: 0 });
      expect((await view(s.asAna, passId)).reading?.status).toBe("failed");
    });

    test("the workflow fails", async () => {
      const s = await seed();
      const passId = await start(s.asAna);
      const tiles = await upload(s, s.asAna, passId, 2);
      const workflowId = await s.t.run(
        async (ctx) => (await ctx.db.get("takeoffAgentPasses", passId))?.workflowId ?? ""
      );
      await s.t.mutation(internal.takeoffAgentPass.onWorkflowComplete, {
        workflowId,
        result: { kind: "failed", error: "boom" },
        context: { passId },
      });
      await s.settle();
      expect((await view(s.asAna, passId)).status).toBe("error");
      await gone(s, tiles);
    });

    test("the sweep deletes what an ended or abandoned pass left behind, and nothing else", async () => {
      const s = await seed();
      // a pass that ended without its release running: closed behind the workflow's back
      const ended = await start(s.asAna);
      const endedTiles = await upload(s, s.asAna, ended, 2);
      await s.t.run(async (ctx) => {
        await ctx.db.patch("takeoffAgentPasses", ended, { status: "error", endedAt: Date.now() });
      });
      // a pass under way, uploading now
      const live = await s.asBia.mutation(api.takeoffAgentPass.startPass, {
        takeoffExternalId: "proj-outra",
        serverReading: true,
      });
      const liveTiles = await upload(s, s.asBia, live.passId, 2);

      expect(await s.t.mutation(internal.takeoffAgentReading.sweep, {})).toBe(1);
      await s.settle();
      await gone(s, endedTiles);
      for (const tile of liveTiles) expect(await s.stored(tile.storageId)).toBe(true);

      // left waiting by a tab that closed: no reading lasts this long
      vi.setSystemTime(Date.now() + PICTURE_TTL_MS + 60_000);
      expect(await s.t.mutation(internal.takeoffAgentReading.sweep, {})).toBe(1);
      await s.settle();
      await gone(s, liveTiles);
      expect((await view(s.asBia, live.passId)).reading).toMatchObject({ status: "failed" });
      // nothing left to sweep
      expect(await s.t.mutation(internal.takeoffAgentReading.sweep, {})).toBe(0);
    });
  });
});
