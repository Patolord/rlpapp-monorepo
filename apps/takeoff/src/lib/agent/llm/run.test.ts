import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { describe, expect, it, vi } from "vitest";
import { REVIEW_LESSONS_TASK } from "../reviewLessons";
import { fakeApp } from "../testContext";
import { buildAgentSystemPrompt, runTakeoffAgentTurn, transcriptToModelMessages } from "./run";

const USAGE = {
  inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 20, text: 20, reasoning: 0 },
};

describe("runTakeoffAgentTurn", () => {
  it("appends company instructions extra only when non-empty", () => {
    const base = buildAgentSystemPrompt();
    expect(buildAgentSystemPrompt("   ")).toBe(base);
    expect(buildAgentSystemPrompt("Use padrão hospitalar.")).toContain("Use padrão hospitalar.");
  });

  it("converts text history into model messages", () => {
    const msgs = transcriptToModelMessages(
      [
        { id: "1", role: "user", text: "Oi", createdAt: 1 },
        { id: "2", role: "assistant", text: "   ", createdAt: 2 },
        { id: "3", role: "assistant", text: "Olá!", createdAt: 3 },
      ],
      "Levante os splits",
    );
    expect(msgs).toEqual([
      { role: "user", content: "Oi" },
      { role: "assistant", content: "Olá!" },
      { role: "user", content: "Levante os splits" },
    ]);
  });

  it("executes a multi-step tool loop against AgentContext and streams deltas", async () => {
    const app = fakeApp();
    let callIndex = 0;

    const mockModel = new MockLanguageModelV4({
      doStream: async () => {
        const turn = callIndex++;
        if (turn === 0) {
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
                  usage: USAGE,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "txt-1" },
              { type: "text-delta", id: "txt-1", delta: "Takeoff " },
              { type: "text-delta", id: "txt-1", delta: "lido com sucesso." },
              { type: "text-end", id: "txt-1" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: "end_turn" },
                usage: USAGE,
              },
            ],
          }),
        };
      },
    });

    const deltas: string[] = [];
    const onToolStart = vi.fn();
    const onToolFinish = vi.fn();
    const onStepFinish = vi.fn();

    const res = await runTakeoffAgentTurn({
      history: [],
      prompt: "Verifique o estado do takeoff",
      ctx: app.ctx,
      modelId: "claude-opus-5-5",
      maxTurns: 5,
      maxTokensPerTurn: 1024,
      modelOverride: mockModel,
      onTextDelta: (d) => deltas.push(d),
      onToolStart,
      onToolFinish,
      onStepFinish,
    });

    expect(res.aborted).toBe(false);
    expect(res.steps).toBe(2);
    expect(res.text).toBe("Takeoff lido com sucesso.");
    expect(deltas.join("")).toBe("Takeoff lido com sucesso.");
    expect(onToolStart).toHaveBeenCalledTimes(1);
    expect(onToolFinish).toHaveBeenCalledTimes(1);
    expect(onStepFinish).toHaveBeenCalledTimes(2);
  });

  it("returns aborted=true cleanly when AbortSignal fires", async () => {
    const app = fakeApp();
    const controller = new AbortController();
    controller.abort();

    const mockModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "end_turn" },
              usage: USAGE,
            },
          ],
        }),
      }),
    });

    const res = await runTakeoffAgentTurn({
      history: [],
      prompt: "Cancelar",
      ctx: app.ctx,
      modelId: "claude-opus-5-5",
      maxTurns: 5,
      maxTokensPerTurn: 1024,
      modelOverride: mockModel,
      abortSignal: controller.signal,
    });

    expect(res.aborted).toBe(true);
  });

  it("prepends compacted summary and merges adjacent same-role turns in transcriptToModelMessages", () => {
    const msgs = transcriptToModelMessages(
      [
        { id: "1", role: "user", text: "Passo 1", createdAt: 1 },
        { id: "2", role: "assistant", text: "   ", createdAt: 2 },
        { id: "3", role: "user", text: "Passo 2", createdAt: 3 },
      ],
      "Continue",
      "- VRF 1 iniciado",
    );
    expect(msgs).toHaveLength(3);
    expect(msgs[0].role).toBe("user");
    expect(String(msgs[0].content)).toContain("VRF 1 iniciado");
    expect(msgs[1].role).toBe("assistant");
    expect(msgs[2]).toEqual({ role: "user", content: "Passo 1\n\nPasso 2\n\nContinue" });
  });

  it("flags hitTurnLimit when maxTurns ends on tool-calls and hitTokenLimit on length", async () => {
    const app = fakeApp();
    const toolOnlyModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            {
              type: "tool-call",
              toolCallId: "tc-limit",
              toolName: "get_takeoff",
              input: "{}",
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: "tool_use" },
              usage: USAGE,
            },
          ],
        }),
      }),
    });

    const turnLimited = await runTakeoffAgentTurn({
      history: [],
      prompt: "Faça tudo",
      ctx: app.ctx,
      modelId: "claude-opus-5-5",
      maxTurns: 1,
      maxTokensPerTurn: 1024,
      modelOverride: toolOnlyModel,
    });
    expect(turnLimited.hitTurnLimit).toBe(true);
    expect(turnLimited.hitTokenLimit).toBe(false);
    expect(turnLimited.lastPromptTokens).toBe(100);

    const truncatedModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: "Parcial..." },
            { type: "text-end", id: "t1" },
            {
              type: "finish",
              finishReason: { unified: "length", raw: "max_tokens" },
              usage: USAGE,
            },
          ],
        }),
      }),
    });
    const tokenLimited = await runTakeoffAgentTurn({
      history: [],
      prompt: "Detalhe",
      ctx: app.ctx,
      modelId: "claude-opus-5-5",
      maxTurns: 5,
      maxTokensPerTurn: 1024,
      modelOverride: truncatedModel,
    });
    expect(tokenLimited.hitTokenLimit).toBe(true);
  });

  it("gives a task its own system prompt and only its tools", async () => {
    const app = fakeApp();
    const calls: { tools: string[]; system: string }[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        const system = options.prompt.find((m) => m.role === "system");
        calls.push({
          tools: (options.tools ?? []).map((t) => t.name),
          system: typeof system?.content === "string" ? system.content : "",
        });
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "t1" },
              { type: "text-delta", id: "t1", delta: "Nada a propor." },
              { type: "text-end", id: "t1" },
              { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
            ],
          }),
        };
      },
    });
    const run = (task?: typeof REVIEW_LESSONS_TASK) =>
      runTakeoffAgentTurn({
        history: [],
        prompt: "Review of the AI suggestions",
        ctx: app.ctx,
        modelId: "claude-opus-5-5",
        maxTurns: 5,
        maxTokensPerTurn: 1024,
        modelOverride: model,
        instructionsExtra: "Use padrão hospitalar.",
        task,
      });

    await run(REVIEW_LESSONS_TASK);
    expect(calls[0].tools.sort()).toEqual([...REVIEW_LESSONS_TASK.tools].sort());
    expect(calls[0].system).toBe(REVIEW_LESSONS_TASK.systemPrompt("Use padrão hospitalar."));

    // the chat keeps the whole method and every tool
    await run();
    expect(calls[1].tools.length).toBeGreaterThan(REVIEW_LESSONS_TASK.tools.length);
    expect(calls[1].system).toBe(buildAgentSystemPrompt("Use padrão hospitalar."));
  });
});
