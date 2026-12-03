import { estimateAgentCallCostMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { fakeApp } from "../agent/testContext";
import { emptyProject } from "../types";
import { compareTakeoffs } from "./compare";
import { buildMcpProxyTools, fetchDevProject } from "./host";
import { type EvalRunMetrics, formatReport, formatSet, totalsOf } from "./report";
import { runEvalAgent } from "./runner";
import { formatTranscript } from "./transcript";

describe("built-in agent eval runner & cost reporting", () => {
  it("runs the built-in AI SDK v7 loop and accumulates tokens, cache hits, cost, and tools", async () => {
    const app = fakeApp();
    let step = 0;

    const mockModel = new MockLanguageModelV4({
      doStream: async () => {
        const current = step++;
        if (current === 0) {
          return {
            stream: simulateReadableStream({
              chunks: [
                {
                  type: "tool-call",
                  toolCallId: "tc-1",
                  toolName: "get_takeoff",
                  input: "{}",
                },
                {
                  type: "finish",
                  finishReason: { unified: "tool-calls", raw: "tool_use" },
                  usage: {
                    inputTokens: { total: 2000, noCache: 500, cacheRead: 1000, cacheWrite: 500 },
                    outputTokens: { total: 100, text: 100, reasoning: 0 },
                  },
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "Levantamento concluído." },
              { type: "text-end", id: "t1" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: "end_turn" },
                usage: {
                  inputTokens: { total: 3000, noCache: 200, cacheRead: 2800, cacheWrite: 0 },
                  outputTokens: { total: 50, text: 50, reasoning: 0 },
                },
              },
            ],
          }),
        };
      },
    });

    const progress: string[] = [];
    const res = await runEvalAgent({
      model: "claude-sonnet-5-5",
      effort: "medium",
      maxTurns: 5,
      ctx: app.ctx,
      modelOverride: mockModel,
      onProgress: (line) => progress.push(line),
    });

    expect(res.text).toBe("Levantamento concluído.");
    expect(res.metrics.model).toBe("claude-sonnet-5-5");
    expect(res.metrics.effort).toBe("medium");
    expect(res.metrics.turns).toBe(2);
    expect(res.metrics.inputTokens).toBe(700);
    expect(res.metrics.outputTokens).toBe(150);
    expect(res.metrics.cacheReadTokens).toBe(3800);
    expect(res.metrics.cacheCreationTokens).toBe(500);
    expect(res.metrics.toolsCalled).toEqual({ get_takeoff: 1 });
    expect(res.metrics.costMicroUsd).toBe(
      estimateAgentCallCostMicroUsd("claude-sonnet-5-5", {
        inputTokens: 700,
        outputTokens: 150,
        cacheReadTokens: 3800,
        cacheCreationTokens: 500,
      }),
    );
    expect(progress.length).toBeGreaterThanOrEqual(3);
    expect(progress).toContain("[agente] Levantamento concluído.");

    // what the agent said and called, turn by turn
    expect(res.transcript).toEqual([
      { turn: 1, text: "", tools: [{ name: "get_takeoff", input: {} }] },
      { turn: 2, text: "Levantamento concluído.", tools: [] },
    ]);
    expect(res.metrics.stoppedAtTurnLimit).toBeUndefined();
    const md = formatTranscript(res.transcript, res.metrics);
    expect(md).toContain("## Turno 1");
    expect(md).toContain("- `get_takeoff` {}");
    expect(md).toContain("Levantamento concluído.");

    // the second turn's history goes out with a cache point on its last message
    const sent = mockModel.doStreamCalls[1].prompt;
    expect(sent[sent.length - 1].providerOptions?.anthropic?.cacheControl).toEqual({
      type: "ephemeral",
    });
  });

  it("flags a run cut off at the turn limit and records failed tool calls", async () => {
    const app = fakeApp();
    const mockModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolCallId: "tc",
              toolName: "add_markings",
              input: JSON.stringify({ item_id: "nao-existe", points: [{ x: 1, y: 1 }] }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool_use" },
              usage: {
                inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 10, text: 10, reasoning: 0 },
              },
            },
          ],
        }),
      }),
    });

    const res = await runEvalAgent({ maxTurns: 2, ctx: app.ctx, modelOverride: mockModel });

    expect(res.metrics.turns).toBe(2);
    expect(res.metrics.stoppedAtTurnLimit).toBe(true);
    expect(res.transcript[0].tools[0].name).toBe("add_markings");
    expect(res.transcript[0].tools[0].error).toBeTruthy();
    expect(formatTranscript(res.transcript, res.metrics)).toContain("Parou no limite de 2 turnos");
    const report = formatReport(compareTakeoffs(emptyProject(), emptyProject()), res.metrics);
    expect(report).toContain("parou no limite, sem terminar");
  });

  it("proxies tool calls over JSON-RPC /mcp and fetches project JSON from /__eval/project", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/mcp")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              content: [
                { type: "image", data: "QUJD", mimeType: "image/webp" },
                { type: "text", text: "ok" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ...emptyProject(), name: "Obra Eval" }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const tools = buildMcpProxyTools("http://127.0.0.1:1420/mcp", {
      fetchFn: mockFetch,
      only: ["view_page", "get_takeoff"],
    });
    // narrowed to a phase's tools
    expect(Object.keys(tools).sort()).toEqual(["get_takeoff", "view_page"]);
    const out = await tools.view_page.execute?.(
      { page: 1 },
      {
        toolCallId: "tc-mcp",
        messages: [],
        abortSignal: new AbortController().signal,
        context: {},
      },
    );
    expect(out).toMatchObject({
      content: expect.arrayContaining([expect.objectContaining({ type: "image" })]),
    });

    const proj = await fetchDevProject("http://127.0.0.1:1420", mockFetch);
    expect(proj.name).toBe("Obra Eval");
  });

  it("includes cost and turns in single and set eval reports when metrics are provided", () => {
    const p = { ...emptyProject(), name: "Obra A" };
    const report = compareTakeoffs(p, p);
    const metrics: EvalRunMetrics = {
      model: "claude-opus-5-5",
      effort: "high",
      turns: 14,
      inputTokens: 12000,
      outputTokens: 4500,
      cacheReadTokens: 180000,
      cacheCreationTokens: 25000,
      costMicroUsd: 1_850_000,
      durationMs: 95_000,
      toolsCalled: { view_page: 5, add_markings: 3 },
      imagesSent: 5,
    };

    const single = formatReport(report, metrics);
    expect(single).toContain("## Custo e execução");
    expect(single).toContain("claude-opus-5-5");
    expect(single).toContain("US$ 1,85");
    expect(single).toContain("14 turnos");

    const setTotals = totalsOf([
      { id: "c1", tags: ["limpo"], report, metrics },
      {
        id: "c2",
        tags: ["escaneado"],
        report,
        metrics: { ...metrics, turns: 26, costMicroUsd: 3_150_000 },
      },
    ]);
    expect(setTotals.totalCostMicroUsd).toBe(5_000_000);
    expect(setTotals.meanCostMicroUsd).toBe(2_500_000);
    expect(setTotals.meanTurns).toBe(20);

    const setMd = formatSet([
      { id: "c1", tags: ["limpo"], report, metrics },
      {
        id: "c2",
        tags: ["escaneado"],
        report,
        metrics: { ...metrics, turns: 26, costMicroUsd: 3_150_000 },
      },
    ]);
    expect(setMd).toContain("Custo total");
    expect(setMd).toContain("US$ 5,00");
    expect(setMd).toContain("US$ 2,50");
    expect(setMd).toContain("20.0");
  });

  it("reuses proxy x-takeoff-run-id across turns, picks single auth, and prices effective proxy model/effort", async () => {
    const app = fakeApp();
    const seenHeaders: { auth: string | null; apiKey: string | null; runId: string | null }[] = [];
    let callIdx = 0;

    const sseOf = (events: string[]) =>
      new Response(events.join(""), {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "x-takeoff-run-id": "run_proxy_123",
          "x-takeoff-agent-model": "claude-opus-5-5",
          "x-takeoff-agent-effort": "high",
        },
      });

    const mockProxyFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const h = new Headers(init?.headers);
      seenHeaders.push({
        auth: h.get("authorization"),
        apiKey: h.get("x-api-key"),
        runId: h.get("x-takeoff-run-id"),
      });
      const turn = callIdx++;
      if (turn === 0) {
        return sseOf([
          'event: message_start\ndata: {"type":"message_start","message":{"id":"m1","type":"message","role":"assistant","content":[],"model":"claude-opus-5-5","stop_reason":null,"usage":{"input_tokens":1000,"output_tokens":1,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}\n\n',
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"get_takeoff","input":{}}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":50}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n',
        ]);
      }
      return sseOf([
        'event: message_start\ndata: {"type":"message_start","message":{"id":"m2","type":"message","role":"assistant","content":[],"model":"claude-opus-5-5","stop_reason":null,"usage":{"input_tokens":500,"output_tokens":1,"cache_read_input_tokens":1000,"cache_creation_input_tokens":0}}}\n\n',
        'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Pronto."}}\n\n',
        'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n',
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":20}}\n\n',
        'event: message_stop\ndata: {"type":"message_stop"}\n\n',
      ]);
    }) as unknown as typeof fetch;

    const res = await runEvalAgent({
      model: "claude-sonnet-5-5",
      effort: "medium",
      maxTurns: 4,
      baseURL: "https://proxy.example/takeoff/agent",
      // Passing both authToken and apiKey must not fail; authToken wins.
      authToken: "jwt-token-xyz",
      apiKey: "sk-ant-ignored",
      ctx: app.ctx,
      fetchFn: mockProxyFetch,
    });

    expect(seenHeaders).toHaveLength(2);
    expect(seenHeaders[0]).toEqual({
      auth: "Bearer jwt-token-xyz",
      apiKey: null,
      runId: null,
    });
    expect(seenHeaders[1]).toEqual({
      auth: "Bearer jwt-token-xyz",
      apiKey: null,
      runId: "run_proxy_123",
    });

    expect(res.text).toBe("Pronto.");
    // Effective model/effort from proxy policy replaces requested sonnet/medium.
    expect(res.metrics.model).toBe("claude-opus-5-5");
    expect(res.metrics.effort).toBe("high");
    expect(res.metrics.costMicroUsd).toBe(
      estimateAgentCallCostMicroUsd("claude-opus-5-5", {
        inputTokens: 1000,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      }) +
        estimateAgentCallCostMicroUsd("claude-opus-5-5", {
          inputTokens: 500,
          outputTokens: 20,
          cacheReadTokens: 1000,
          cacheCreationTokens: 0,
        }),
    );
  });
});
