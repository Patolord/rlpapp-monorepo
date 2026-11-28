import { estimateAgentCallCostMicroUsd } from "@rlpapp/shared/takeoff/agentModels";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { fakeApp } from "../agent/testContext";
import { emptyProject } from "../types";
import { compareTakeoffs } from "./compare";
import { type EvalRunMetrics, formatReport, formatSet, totalsOf } from "./report";
import { buildMcpProxyTools, fetchDevProject, runEvalAgent } from "./runner";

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

    const seen: string[] = [];
    const tools = buildMcpProxyTools(
      "http://127.0.0.1:1420/mcp",
      (name) => seen.push(name),
      mockFetch,
    );
    const out = await tools.view_page.execute?.(
      { page: 1 },
      {
        toolCallId: "tc-mcp",
        messages: [],
        abortSignal: new AbortController().signal,
        context: {},
      },
    );
    expect(seen).toEqual(["view_page"]);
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
});
