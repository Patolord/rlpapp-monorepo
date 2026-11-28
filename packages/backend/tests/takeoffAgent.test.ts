import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  DEFAULT_TAKEOFF_AGENT_SETTINGS,
  estimateAgentCallCostMicroUsd,
} from "@rlpapp/shared/takeoff/agentModels";
import { api, internal } from "../convex/_generated/api";
import {
  agentCorsHeaders,
  AnthropicSseUsageParser,
  countMessageImages,
  createAnthropicUsageTeeStream,
  isAllowedAgentCorsOrigin,
  MAX_PROXY_REQUEST_BYTES,
  sanitizeAnthropicRequestBody,
} from "../convex/model/procurement/takeoffAgentPolicy";
import { setup, withUser } from "./helpers";

function sseStreamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

const SAMPLE_SSE_CHUNKS = [
  'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","content":[],"model":"claude-opus-5-5","stop_reason":null,"usage":{"input_tokens":1200,"cache_creation_input_tokens":400,"cache_read_input_tokens":3000,"output_tokens":1}}}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
  'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Lendo a planta..."}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
  'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"view_page","input":{}}}\n\n',
  'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
  'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":250}}\n\n',
  'event: message_stop\ndata: {"type":"message_stop"}\n\n',
];

describe("takeoffAgentPolicy", () => {
  test("sanitizes body: forces model/effort, caps max_tokens, drops unknown keys, counts images", () => {
    const res = sanitizeAnthropicRequestBody(
      {
        model: "claude-expensive-fake",
        max_tokens: 999999,
        stream: true,
        unknown_field: "drop-me",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Veja" },
              { type: "image", source: { type: "base64", data: "abc" } },
              {
                type: "tool_result",
                tool_use_id: "t1",
                content: [{ type: "image", source: { type: "base64", data: "def" } }],
              },
            ],
          },
        ],
      },
      {
        ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
        enabled: true,
        model: "claude-sonnet-5-5",
        effort: "medium",
        maxTokensPerTurn: 4096,
      }
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.body.model).toBe("claude-sonnet-5-5");
    expect(res.body.max_tokens).toBe(4096);
    expect(res.body.output_config).toEqual({ effort: "medium" });
    expect("unknown_field" in res.body).toBe(false);
    expect(res.imageCount).toBe(2);
    expect(res.stream).toBe(true);
    expect(countMessageImages(res.body.messages)).toBe(2);
  });

  test("parses Anthropic SSE usage across arbitrary chunk splits", () => {
    const parser = new AnthropicSseUsageParser();
    const raw = SAMPLE_SSE_CHUNKS.join("");
    // Split every 17 characters to exercise partial-line buffering.
    const encoder = new TextEncoder();
    for (let i = 0; i < raw.length; i += 17) {
      parser.push(encoder.encode(raw.slice(i, i + 17)));
    }
    expect(parser.finish()).toEqual({
      inputTokens: 1200,
      outputTokens: 250,
      cacheReadTokens: 3000,
      cacheCreationTokens: 400,
      stopReason: "tool_use",
      toolsCalled: ["view_page"],
    });
  });

  test("createAnthropicUsageTeeStream commits usage before close and on cancel/abort", async () => {
    // Normal completion
    const events: string[] = [];
    let finishedOk: {
      status: string;
      usage: { inputTokens: number; outputTokens: number; toolsCalled: string[] };
    } | null = null;
    const teed = createAnthropicUsageTeeStream(
      sseStreamFromChunks(SAMPLE_SSE_CHUNKS),
      async (res) => {
        events.push("onFinish");
        finishedOk = res;
      }
    );
    const body = await new Response(teed).text();
    events.push("readDone");
    expect(body).toContain("Lendo a planta...");
    expect(events).toEqual(["onFinish", "readDone"]);
    expect(finishedOk?.status).toBe("ok");
    expect(finishedOk?.usage.inputTokens).toBe(1200);
    expect(finishedOk?.usage.outputTokens).toBe(250);
    expect(finishedOk?.usage.toolsCalled).toEqual(["view_page"]);

    // Client cancel / abort
    let finishedAbort: { status: string; usage: { inputTokens: number } } | null = null;
    const encoder = new TextEncoder();
    let sentFirst = false;
    const openStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (!sentFirst) {
          sentFirst = true;
          controller.enqueue(encoder.encode(SAMPLE_SSE_CHUNKS[0]!));
        }
      },
    });
    const teedAbort = createAnthropicUsageTeeStream(openStream, async (res) => {
      finishedAbort = res;
    });
    const reader = teedAbort.getReader();
    await reader.read();
    await reader.cancel();
    expect(finishedAbort?.status).toBe("aborted");
    expect(finishedAbort?.usage.inputTokens).toBe(1200);
  });

  test("createAnthropicUsageTeeStream waits for in-flight EOF onFinish when cancel races", async () => {
    let releaseFinish!: () => void;
    let finishStarted = false;
    let finishCompleted = false;
    const teed = createAnthropicUsageTeeStream(
      sseStreamFromChunks(SAMPLE_SSE_CHUNKS),
      async () => {
        finishStarted = true;
        await new Promise<void>((resolve) => {
          releaseFinish = resolve;
        });
        finishCompleted = true;
      }
    );

    const reader = teed.getReader();
    // Drain all chunks until EOF triggers finalize("ok"), which stalls on releaseFinish.
    for (let i = 0; i < SAMPLE_SSE_CHUNKS.length; i++) {
      const { done } = await reader.read();
      expect(done).toBe(false);
    }
    const eofRead = reader.read();
    // Let pull() reach EOF and start onFinish.
    await new Promise((r) => setTimeout(r, 10));
    expect(finishStarted).toBe(true);
    expect(finishCompleted).toBe(false);

    let cancelResolved = false;
    const cancelPromise = reader.cancel().then(() => {
      cancelResolved = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    // Cancel must NOT resolve before onFinish finishes committing.
    expect(cancelResolved).toBe(false);

    releaseFinish();
    await Promise.all([eofRead, cancelPromise]);
    expect(finishCompleted).toBe(true);
    expect(cancelResolved).toBe(true);
  });
});

describe("takeoffAgent Convex functions & HTTP proxy", () => {
  const originalKey = process.env.ANTHROPIC_API_KEY;
  const originalBase = process.env.ANTHROPIC_BASE_URL;

  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
    delete process.env.ANTHROPIC_BASE_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalKey;
    if (originalBase === undefined) delete process.env.ANTHROPIC_BASE_URL;
    else process.env.ANTHROPIC_BASE_URL = originalBase;
  });

  async function seedUsers() {
    const t = setup();
    const asAdmin = await withUser(t, {
      clerkId: "admin_1",
      name: "Admin",
      roles: ["admin"],
    });
    const asEstimator = await withUser(t, {
      clerkId: "est_1",
      name: "Orçamentista Ana",
      roles: ["takeoff"],
    });
    const asDenied = await withUser(t, {
      clerkId: "est_denied",
      name: "Orçamentista Sem IA",
      roles: ["takeoff"],
      permissionDenials: ["takeoff.agente"],
    });
    return { t, asAdmin, asEstimator, asDenied };
  }

  test("settings default to disabled, save with audit, and reflect in client status", async () => {
    const { asAdmin, asEstimator, asDenied } = await seedUsers();
    const now = Date.UTC(2026, 10, 28, 15, 0);

    const before = await asEstimator.query(api.takeoffAgent.getStatus, { now });
    expect(before.hasPermission).toBe(true);
    expect(before.enabled).toBe(false);
    expect(before.model).toBe("claude-opus-5-5");

    const deniedStatus = await asDenied.query(api.takeoffAgent.getStatus, { now });
    expect(deniedStatus.hasPermission).toBe(false);

    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      enabled: true,
      model: "claude-sonnet-5-5",
      effort: "medium",
      monthlyCompanyBudgetUsdCents: 15_000,
      monthlyUserBudgetUsdCents: 3_000,
      maxTurnsPerRun: 45,
      maxTokensPerTurn: 8_192,
      promptVersion: "v2",
      instructionsExtra: "Sempre separar VRF e Split em abas distintas.",
    });

    const after = await asEstimator.query(api.takeoffAgent.getStatus, { now });
    expect(after.enabled).toBe(true);
    expect(after.model).toBe("claude-sonnet-5-5");
    expect(after.effort).toBe("medium");
    expect(after.promptVersion).toBe("v2");
    expect(after.instructionsExtra).toBe(
      "Sempre separar VRF e Split em abas distintas."
    );
  });

  test("CORS preflight allows Tauri and dev Vite origins and omits unknown origins", async () => {
    const t = setup();
    const okRes = await t.fetch("/takeoff/agent/messages", {
      method: "OPTIONS",
      headers: { Origin: "tauri://localhost" },
    });
    expect(okRes.status).toBe(204);
    expect(okRes.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");

    const unknownRes = await t.fetch("/takeoff/agent/messages", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(unknownRes.status).toBe(204);
    expect(unknownRes.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("proxy rejects unauthenticated, denied permission, disabled agent, and missing API key", async () => {
    const { t, asAdmin, asEstimator, asDenied } = await seedUsers();
    const payload = JSON.stringify({
      messages: [{ role: "user", content: "Oi" }],
      stream: true,
    });

    // Missing API key -> 503
    delete process.env.ANTHROPIC_API_KEY;
    const noKey = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: payload,
    });
    expect(noKey.status).toBe(503);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";

    // Unauthenticated -> 401
    const unauth = await t.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: payload,
    });
    expect(unauth.status).toBe(401);

    // Denied takeoff.agente -> 403
    const denied = await asDenied.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: payload,
    });
    expect(denied.status).toBe(403);

    // Agent disabled -> 403
    const disabled = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: payload,
    });
    expect(disabled.status).toBe(403);

    // Enable agent, verify startRun enforces permission
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
    });
    await expect(asDenied.mutation(api.takeoffAgent.startRun, {})).rejects.toThrow(
      "takeoff.agente"
    );
  });

  test("proxy enforces body policy, records usage ledger, and updates dashboard", async () => {
    const { t, asAdmin, asEstimator } = await seedUsers();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
      model: "claude-opus-5-5",
      effort: "high",
      maxTokensPerTurn: 4096,
    });

    const started = await asEstimator.mutation(api.takeoffAgent.startRun, {
      takeoffExternalId: "proj-lorena",
      takeoffName: "Obra Lorena",
    });

    let forwardedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      forwardedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          stop_reason: "tool_use",
          content: [
            { type: "text", text: "Lendo a planta..." },
            { type: "tool_use", id: "toolu_1", name: "view_page", input: {} },
          ],
          usage: {
            input_tokens: 1200,
            cache_creation_input_tokens: 400,
            cache_read_input_tokens: 3000,
            output_tokens: 250,
          },
        }),
        {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        }
      );
    });

    const res = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:1420",
        "x-takeoff-run-id": started.runId,
      },
      body: JSON.stringify({
        model: "claude-fake-override",
        max_tokens: 50_000,
        stream: false,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Analise a planta" },
              { type: "image", source: { type: "base64", data: "ZmFrZQ==" } },
            ],
          },
        ],
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:1420");
    expect(res.headers.get("x-takeoff-agent-model")).toBe("claude-opus-5-5");
    expect(res.headers.get("x-takeoff-agent-effort")).toBe("high");
    const responseBody = await res.text();
    expect(responseBody).toContain("Lendo a planta...");

    // Verify policy enforced on forwarded upstream request
    expect(forwardedBody).not.toBeNull();
    expect(forwardedBody!.model).toBe("claude-opus-5-5");
    expect(forwardedBody!.max_tokens).toBe(4096);
    expect(forwardedBody!.output_config).toEqual({ effort: "high" });

    // Verify ledger rows persisted
    const expectedCost = estimateAgentCallCostMicroUsd("claude-opus-5-5", {
      inputTokens: 1200,
      outputTokens: 250,
      cacheReadTokens: 3000,
      cacheCreationTokens: 400,
    });
    const calls = await t.run((ctx) => ctx.db.query("takeoffAgentCalls").collect());
    expect(calls).toHaveLength(1);
    expect(calls[0]!.status).toBe("ok");
    expect(calls[0]!.toolsCalled).toEqual(["view_page"]);
    expect(calls[0]!.imageCount).toBe(1);
    expect(calls[0]!.costMicroUsd).toBe(expectedCost);
    expect(calls[0]!.stopReason).toBe("tool_use");

    const run = await t.run((ctx) => ctx.db.get("takeoffAgentRuns", started.runId));
    expect(run?.turns).toBe(1);
    expect(run?.inFlightCalls).toBe(0);
    expect(run?.costMicroUsd).toBe(expectedCost);

    // Finish run + report review stats
    await asEstimator.mutation(api.takeoffAgent.finishRun, {
      runId: started.runId,
      status: "completed",
    });
    await asEstimator.mutation(api.takeoffAgent.reportReviewStats, {
      runId: started.runId,
      pending: 0,
      accepted: 18,
      edited: 2,
      rejected: 1,
    });

    const dash = await asAdmin.query(api.takeoffAgent.getDashboard, {
      now: Date.now(),
    });
    expect(dash.totals.runs).toBe(1);
    expect(dash.totals.turns).toBe(1);
    expect(dash.totals.costMicroUsd).toBe(expectedCost);
    expect(dash.totals.acceptedCount).toBe(18);
    expect(dash.totals.editedCount).toBe(2);
    expect(dash.totals.rejectedCount).toBe(1);
    expect(dash.byUser).toHaveLength(1);
    expect(dash.byUser[0]!.userName).toBe("Orçamentista Ana");
    expect(dash.recentRuns[0]!.takeoffName).toBe("Obra Lorena");
  });

  test("proxy streams SSE chunks unchanged to the caller", async () => {
    const { asAdmin, asEstimator } = await seedUsers();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
    });
    const started = await asEstimator.mutation(api.takeoffAgent.startRun, {});

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(sseStreamFromChunks(SAMPLE_SSE_CHUNKS), {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      })
    );
    // Silence convex-test context warning when ReadableStream pull finalizes after t.fetch returns.
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: {
        Origin: "tauri://localhost",
        "x-takeoff-run-id": started.runId,
      },
      body: JSON.stringify({
        stream: true,
        messages: [{ role: "user", content: "Oi" }],
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("tauri://localhost");
    const streamed = await res.text();
    expect(streamed).toContain("Lendo a planta...");
    expect(streamed).toContain("message_stop");
  });

  test("proxy enforces monthly budget cap and passes through upstream 529 errors", async () => {
    const { t, asAdmin, asEstimator } = await seedUsers();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
      // Set budget to US$ 0.50 (50 cents)
      monthlyUserBudgetUsdCents: 50,
    });

    // Upstream 529 passes through and releases inFlightCalls
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), {
        status: 529,
        headers: { "content-type": "application/json" },
      })
    );
    const overloaded = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: JSON.stringify({
        stream: true,
        messages: [{ role: "user", content: "Oi" }],
      }),
    });
    expect(overloaded.status).toBe(529);

    // Exhaust user budget through a recorded call (US$ 0.80 > US$ 0.50 cap)
    const runDoc = await t.run((ctx) => ctx.db.query("takeoffAgentRuns").first());
    expect(runDoc).not.toBeNull();
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: runDoc!._id,
      userId: runDoc!.userId,
      month: runDoc!.month,
      turn: 2,
      model: "claude-opus-5-5",
      inputTokens: 200_000, // 200k * $4/M = $0.80 (800,000 micro-USD)
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      requestBytes: 100,
      imageCount: 0,
      toolsCalled: [],
      durationMs: 500,
      status: "ok",
    });

    const capped = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: JSON.stringify({
        stream: true,
        messages: [{ role: "user", content: "Oi" }],
      }),
    });
    expect(capped.status).toBe(429);
    const body = (await capped.json()) as { error?: { message?: string } };
    expect(body.error?.message).toContain("orçamento mensal");
  });

  test("proxy rejects oversized streamed bodies, month rollover reuse, in-flight turn overruns, and releases inFlight on body read failure", async () => {
    const { t, asAdmin, asEstimator } = await seedUsers();
    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
      maxTurnsPerRun: 1,
    });

    // 1. Oversized body without Content-Length is rejected with 413 during bounded read.
    const chunk = new Uint8Array(1024 * 1024);
    let chunksRead = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksRead++;
        if (chunksRead <= 20) {
          controller.enqueue(chunk);
        } else {
          controller.close();
        }
      },
    });
    const tooBig = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      body: hugeStream,
      // @ts-expect-error duplex required by Node undici Request for streamed body
      duplex: "half",
    });
    expect(tooBig.status).toBe(413);
    expect(chunksRead).toBeLessThanOrEqual(
      Math.ceil(MAX_PROXY_REQUEST_BYTES / chunk.byteLength) + 2
    );

    // 2. Non-streaming upstream body read error releases inFlightCalls and returns 502.
    const started = await asEstimator.mutation(api.takeoffAgent.startRun, {});
    const brokenBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("upstream socket reset"));
      },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(brokenBody, {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );
    const failedRead = await asEstimator.fetch("/takeoff/agent/messages", {
      method: "POST",
      headers: { "x-takeoff-run-id": started.runId },
      body: JSON.stringify({
        stream: false,
        messages: [{ role: "user", content: "Oi" }],
      }),
    });
    expect(failedRead.status).toBe(502);
    const afterFailure = await t.run((ctx) =>
      ctx.db.get("takeoffAgentRuns", started.runId)
    );
    expect(afterFailure?.inFlightCalls).toBe(0);
    expect(afterFailure?.turns).toBe(1);

    // 3. Turn limit counts turns + inFlightCalls so concurrent turns cannot exceed maxTurnsPerRun.
    const startedTurnCap = await asEstimator.mutation(api.takeoffAgent.startRun, {});
    const firstAuth = await asEstimator.mutation(
      internal.takeoffAgent.authorizeTurn,
      { runId: startedTurnCap.runId }
    );
    expect(firstAuth.ok).toBe(true);
    // Still 0 recorded turns, but 1 in-flight call == maxTurnsPerRun (1) -> second call rejected.
    const secondAuth = await asEstimator.mutation(
      internal.takeoffAgent.authorizeTurn,
      { runId: startedTurnCap.runId }
    );
    expect(secondAuth.ok).toBe(false);
    if (!secondAuth.ok) {
      expect(secondAuth.code).toBe("TURN_LIMIT_REACHED");
    }

    // 4. Reusing a run across a BRT month boundary is rejected with 409 RUN_MONTH_EXPIRED.
    const oldRun = await asEstimator.mutation(api.takeoffAgent.startRun, {});
    await t.run(async (ctx) => {
      await ctx.db.patch("takeoffAgentRuns", oldRun.runId, {
        month: "2020-01",
      });
    });
    const staleMonthAuth = await asEstimator.mutation(
      internal.takeoffAgent.authorizeTurn,
      { runId: oldRun.runId }
    );
    expect(staleMonthAuth.ok).toBe(false);
    if (!staleMonthAuth.ok) {
      expect(staleMonthAuth.status).toBe(409);
      expect(staleMonthAuth.code).toBe("RUN_MONTH_EXPIRED");
    }
  });

  test("permite CORS para Tauri, app.rlpeng.com.br, dev web e previews da Vercel", () => {
    expect(isAllowedAgentCorsOrigin("tauri://localhost")).toBe(true);
    expect(isAllowedAgentCorsOrigin("https://app.rlpeng.com.br")).toBe(true);
    expect(isAllowedAgentCorsOrigin("http://localhost:3001")).toBe(true);
    expect(
      isAllowedAgentCorsOrigin("https://rlpapp-web-git-takeoff.vercel.app")
    ).toBe(true);
    expect(
      isAllowedAgentCorsOrigin(
        "https://takeoff.rlpeng.com.br",
        "https://takeoff.rlpeng.com.br/app"
      )
    ).toBe(true);
    expect(isAllowedAgentCorsOrigin("https://evil.example.com")).toBe(false);

    const allowedReq = new Request("https://example.convex.site/takeoff/agent/messages", {
      headers: { Origin: "https://app.rlpeng.com.br" },
    });
    expect(agentCorsHeaders(allowedReq)["Access-Control-Allow-Origin"]).toBe(
      "https://app.rlpeng.com.br"
    );

    const deniedReq = new Request("https://example.convex.site/takeoff/agent/messages", {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(agentCorsHeaders(deniedReq)["Access-Control-Allow-Origin"]).toBeUndefined();
  });

  test("diagnostica execuções no dashboard e detalha turnos em getRunDetail", async () => {
    const t = setup();
    const asAdmin = await withUser(t, {
      clerkId: "diag_admin",
      roles: ["admin"],
      name: "Admin RLP",
    });
    const asEstimator = await withUser(t, {
      clerkId: "diag_est",
      roles: ["engenharia", "takeoff"],
      name: "Orçamentista VRF",
    });
    const asHr = await withUser(t, {
      clerkId: "diag_hr",
      roles: ["rh"],
      name: "Analista RH",
    });

    await asAdmin.mutation(api.takeoffAgent.saveSettings, {
      ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
      enabled: true,
      maxTurnsPerRun: 5,
      maxTokensPerTurn: 4096,
    });

    // Run 1: finished cleanly with end_turn
    const normalRun = await asEstimator.mutation(api.takeoffAgent.startRun, {
      takeoffName: "Clínica VRF - OK",
    });
    const normalAuth = await asEstimator.mutation(internal.takeoffAgent.authorizeTurn, {
      runId: normalRun.runId,
    });
    expect(normalAuth.ok).toBe(true);
    if (!normalAuth.ok) return;
    const userId = normalAuth.userId;
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: normalRun.runId,
      userId,
      month: normalAuth.month,
      turn: 1,
      model: normalAuth.settings.model,
      inputTokens: 1200,
      outputTokens: 600,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      requestBytes: 18_000,
      imageCount: 1,
      toolsCalled: ["view_page", "add_vrf_runs"],
      durationMs: 2_300,
      status: "ok",
      stopReason: "end_turn",
    });
    await asEstimator.mutation(api.takeoffAgent.finishRun, {
      runId: normalRun.runId,
      status: "completed",
    });

    // Run 2: hit turn_limit (completed while last call still asked for tool_use)
    const turnLimitRun = await asEstimator.mutation(api.takeoffAgent.startRun, {
      takeoffName: "Hospital VRF - Turnos",
    });
    const tlAuth1 = await asEstimator.mutation(internal.takeoffAgent.authorizeTurn, {
      runId: turnLimitRun.runId,
    });
    expect(tlAuth1.ok).toBe(true);
    if (!tlAuth1.ok) return;
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: turnLimitRun.runId,
      userId,
      month: tlAuth1.month,
      turn: 1,
      model: tlAuth1.settings.model,
      inputTokens: 2000,
      outputTokens: 900,
      cacheReadTokens: 500,
      cacheCreationTokens: 0,
      requestBytes: 42_000,
      imageCount: 1,
      toolsCalled: ["get_vrf_summary", "create_vrf_system"],
      durationMs: 3_100,
      status: "ok",
      stopReason: "tool_use",
    });
    const tlAuth2 = await asEstimator.mutation(internal.takeoffAgent.authorizeTurn, {
      runId: turnLimitRun.runId,
    });
    expect(tlAuth2.ok).toBe(true);
    if (!tlAuth2.ok) return;
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: turnLimitRun.runId,
      userId,
      month: tlAuth2.month,
      turn: 2,
      model: tlAuth2.settings.model,
      inputTokens: 3200,
      outputTokens: 1500,
      cacheReadTokens: 1200,
      cacheCreationTokens: 0,
      requestBytes: 85_000,
      imageCount: 2,
      toolsCalled: ["add_vrf_runs"],
      durationMs: 4_500,
      status: "ok",
      stopReason: "tool_use",
    });
    await asEstimator.mutation(api.takeoffAgent.finishRun, {
      runId: turnLimitRun.runId,
      status: "completed",
    });

    // Run 3: hit max_tokens on turn 1, then a small follow-up turn 2 (100 output tokens)
    // to confirm diagnostics aggregate peak output across all calls, not just lastOutputTokens.
    const maxTokensRun = await asEstimator.mutation(api.takeoffAgent.startRun, {
      takeoffName: "Torre VRF - Tokens",
    });
    const mtAuth1 = await asEstimator.mutation(internal.takeoffAgent.authorizeTurn, {
      runId: maxTokensRun.runId,
    });
    expect(mtAuth1.ok).toBe(true);
    if (!mtAuth1.ok) return;
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: maxTokensRun.runId,
      userId,
      month: mtAuth1.month,
      turn: 1,
      model: mtAuth1.settings.model,
      inputTokens: 2800,
      outputTokens: 4096,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      requestBytes: 64_000,
      imageCount: 1,
      toolsCalled: ["add_vrf_runs"],
      durationMs: 7_200,
      status: "ok",
      stopReason: "max_tokens",
    });
    const mtAuth2 = await asEstimator.mutation(internal.takeoffAgent.authorizeTurn, {
      runId: maxTokensRun.runId,
    });
    expect(mtAuth2.ok).toBe(true);
    if (!mtAuth2.ok) return;
    await t.mutation(internal.takeoffAgent.recordCall, {
      runId: maxTokensRun.runId,
      userId,
      month: mtAuth2.month,
      turn: 2,
      model: mtAuth2.settings.model,
      inputTokens: 3000,
      outputTokens: 100,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      requestBytes: 12_000,
      imageCount: 0,
      toolsCalled: [],
      durationMs: 900,
      status: "ok",
      stopReason: "max_tokens",
    });
    await asEstimator.mutation(api.takeoffAgent.finishRun, {
      runId: maxTokensRun.runId,
      status: "completed",
    });

    const now = Date.now();
    const dashboard = await asAdmin.query(api.takeoffAgent.getDashboard, { now });
    expect(dashboard.diagnostics.totalRuns).toBe(3);
    expect(dashboard.diagnostics.normal).toBe(1);
    expect(dashboard.diagnostics.turnLimit).toBe(1);
    expect(dashboard.diagnostics.maxTokens).toBe(1);
    expect(dashboard.diagnostics.issueRuns).toBe(2);
    expect(dashboard.diagnostics.maxOutputTokensObserved).toBe(4096);
    expect(dashboard.diagnostics.nearTokenLimitCount).toBe(1);

    const byName = new Map(dashboard.recentRuns.map((r) => [r.takeoffName, r]));
    expect(byName.get("Clínica VRF - OK")?.diagnostic).toBe("normal");
    expect(byName.get("Hospital VRF - Turnos")?.diagnostic).toBe("turn_limit");
    expect(byName.get("Hospital VRF - Turnos")?.lastStopReason).toBe("tool_use");
    expect(byName.get("Hospital VRF - Turnos")?.lastToolsCalled).toEqual(["add_vrf_runs"]);
    expect(byName.get("Torre VRF - Tokens")?.diagnostic).toBe("max_tokens");
    expect(byName.get("Torre VRF - Tokens")?.lastOutputTokens).toBe(100);

    // Drill-down returns ordered turns and aggregated metrics
    const detail = await asAdmin.query(api.takeoffAgent.getRunDetail, {
      runId: turnLimitRun.runId,
      now,
    });
    expect(detail.run.diagnostic).toBe("turn_limit");
    expect(detail.calls.map((c) => c.turn)).toEqual([1, 2]);
    expect(detail.metrics.peakOutputTokens).toBe(1500);
    expect(detail.metrics.peakRequestBytes).toBe(85_000);
    expect(detail.metrics.totalImages).toBe(3);
    expect(detail.metrics.totalDurationMs).toBe(7_600);
    expect(detail.metrics.toolCounts).toEqual([
      { name: "add_vrf_runs", count: 1 },
      { name: "create_vrf_system", count: 1 },
      { name: "get_vrf_summary", count: 1 },
    ]);

    // HR role without engineering/purchasing access cannot read run details
    await expect(
      asHr.query(api.takeoffAgent.getRunDetail, {
        runId: turnLimitRun.runId,
        now,
      })
    ).rejects.toThrow();
  });
});
