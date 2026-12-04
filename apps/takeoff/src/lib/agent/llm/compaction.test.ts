import type { ModelMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import {
  compactStepMessagesIfNeeded,
  estimateTranscriptContext,
  findSafeStepCompactionCut,
  midRunCompactThreshold,
  splitMessagesForChatCompaction,
  summarizeChatMessages,
} from "./compaction";
import { emptyTranscript, type TranscriptMessage } from "./transcript";

const USAGE = {
  inputTokens: { total: 200, noCache: 200, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 80, text: 80, reasoning: 0 },
};

function makeMsg(i: number, text = "Mensagem de teste"): TranscriptMessage {
  return {
    id: `m${i}`,
    role: i % 2 === 0 ? "user" : "assistant",
    text,
    createdAt: i * 1000,
  };
}

describe("agent context estimation and LLM compaction", () => {
  it("computes ok, compact_suggested, and new_chat_suggested health levels accurately", () => {
    const small = {
      ...emptyTranscript("p1"),
      messages: [makeMsg(0, "Oi"), makeMsg(1, "Olá")],
    };
    const sSmall = estimateTranscriptContext(small, "claude-opus-5-5");
    expect(sSmall.health).toBe("ok");
    expect(sSmall.canCompact).toBe(false);
    expect(sSmall.contextWindowTokens).toBe(200_000);

    const medium = {
      ...emptyTranscript("p1"),
      lastContextTokens: 120_000, // 60% of 200k
      messages: Array.from({ length: 8 }, (_, i) => makeMsg(i)),
    };
    const sMed = estimateTranscriptContext(medium, "claude-opus-5-5");
    expect(sMed.percent).toBe(60);
    expect(sMed.health).toBe("compact_suggested");
    expect(sMed.canCompact).toBe(true);
    expect(sMed.shouldAutoCompactBeforeSend).toBe(false);

    const large = {
      ...emptyTranscript("p1"),
      lastContextTokens: 168_000, // 84% of 200k
      messages: Array.from({ length: 8 }, (_, i) => makeMsg(i)),
    };
    const sLarge = estimateTranscriptContext(large, "claude-opus-5-5");
    expect(sLarge.percent).toBe(84);
    expect(sLarge.health).toBe("new_chat_suggested");
    expect(sLarge.shouldAutoCompactBeforeSend).toBe(true);
  });

  it("compacts a run before the model's long-context price band, or near the window without one", () => {
    // 72% of the 200K window
    expect(midRunCompactThreshold("claude-opus-5-5")).toBe(144_000);
    expect(midRunCompactThreshold("claude-sonnet-5-5")).toBe(144_000);
    // Haiku 5.5 bills a prompt above 100K at five times the rate: compact at 85% of it
    expect(midRunCompactThreshold("claude-haiku-5-5")).toBe(85_000);
  });

  it("asks to compact a Haiku chat as it nears the price band, long before the window", () => {
    const chat = {
      ...emptyTranscript("p1"),
      lastContextTokens: 90_000, // 45% of the window, past 85% of Haiku's 100K band
      messages: Array.from({ length: 8 }, (_, i) => makeMsg(i)),
    };
    const haiku = estimateTranscriptContext(chat, "claude-haiku-5-5");
    expect(haiku.priceTier).toEqual({ promptTokenThreshold: 100_000, inputMultiplier: 5 });
    expect(haiku.health).toBe("compact_suggested");
    expect(haiku.shouldAutoCompactBeforeSend).toBe(true);

    const opus = estimateTranscriptContext(chat, "claude-opus-5-5");
    expect(opus.priceTier).toBeNull();
    expect(opus.health).toBe("ok");
    expect(opus.shouldAutoCompactBeforeSend).toBe(false);
  });

  it("splits chat messages while keeping recent exchanges verbatim", () => {
    const msgs = Array.from({ length: 8 }, (_, i) => makeMsg(i));
    const { toCompact, toKeep } = splitMessagesForChatCompaction(msgs, 4);
    expect(toCompact.map((m) => m.id)).toEqual(["m0", "m1", "m2", "m3"]);
    expect(toKeep.map((m) => m.id)).toEqual(["m4", "m5", "m6", "m7"]);
  });

  it("summarizes older chat messages via the LLM and falls back if model returns empty", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "- Escala 1:50 calibrada\n- VRF 1 iniciado" }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: USAGE,
        warnings: [],
      }),
    });

    const res = await summarizeChatMessages({
      model,
      existingSummary: "- Obra Clínica Central",
      messagesToCompact: [makeMsg(0, "Calibre 1:50"), makeMsg(1, "Escala calibrada")],
    });
    expect(res.usedFallback).toBe(false);
    expect(res.summary).toContain("VRF 1 iniciado");

    const emptyModel = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "   " }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: USAGE,
        warnings: [],
      }),
    });
    const fallback = await summarizeChatMessages({
      model: emptyModel,
      messagesToCompact: [makeMsg(0, "Levante o VRF da cobertura")],
    });
    expect(fallback.usedFallback).toBe(true);
    expect(fallback.summary).toContain("Levante o VRF da cobertura");
  });

  it("never splits a tool-call / tool-result pair during mid-run compaction", async () => {
    const msgs: ModelMessage[] = [{ role: "user", content: "Levante o sistema VRF completo" }];
    for (let i = 0; i < 6; i++) {
      msgs.push({
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: `tc_${i}`,
            toolName: "add_vrf_runs",
            input: { index: i },
          },
        ],
      });
      msgs.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: `tc_${i}`,
            toolName: "add_vrf_runs",
            output: { type: "text", value: `created run ${i}` },
          },
        ],
      });
    }

    const cut = findSafeStepCompactionCut(msgs, 5);
    expect(cut).not.toBeNull();
    if (cut !== null) {
      expect(msgs[cut].role).toBe("assistant");
    }

    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "- Criados trechos VRF 0..2\n- Continuar trechos finais" }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: USAGE,
        warnings: [],
      }),
    });

    const compacted = await compactStepMessagesIfNeeded({
      model,
      messages: msgs,
      thresholdTokens: midRunCompactThreshold("claude-opus-5-5"),
      lastMeasuredPromptTokens: 155_000,
    });
    expect(compacted.compacted).toBe(true);
    expect(compacted.summarizedCount).toBeGreaterThanOrEqual(3);
    expect(compacted.messages[0]).toEqual(msgs[0]);
    // Verify no orphaned leading tool message and valid alternation around the summary bridge
    expect(compacted.messages[1].role).toBe("assistant");
    expect(compacted.messages[2].role).toBe("user");
    expect(compacted.messages[3].role).toBe("assistant");
  });
});
