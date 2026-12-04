import { describe, expect, test } from "vitest";
import {
  agentMonthKey,
  DEFAULT_TAKEOFF_AGENT_MODEL,
  estimateAgentCallCostMicroUsd,
  findTakeoffAgentModel,
  formatUsdFromCents,
  formatUsdFromMicroUsd,
  isLongContextAgentCall,
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  isValidAgentMonthKey,
  longContextPricingForAgentModel,
  usdCentsToMicroUsd,
} from "../src/takeoff/agentModels";

describe("agentModels", () => {
  test("knows the long-context band of a model, and when a turn is billed at it", () => {
    expect(longContextPricingForAgentModel("claude-haiku-5-5")).toEqual({
      promptTokenThreshold: 100_000,
      inputMultiplier: 5,
    });
    expect(longContextPricingForAgentModel("claude-sonnet-5-5")).toBeNull();
    expect(longContextPricingForAgentModel(undefined)).toBeNull();

    // the threshold counts the whole prompt: uncached, cache reads and cache writes
    const under = { inputTokens: 2_000, outputTokens: 500, cacheReadTokens: 98_000 };
    const over = { ...under, cacheCreationTokens: 1 };
    expect(isLongContextAgentCall("claude-haiku-5-5", under)).toBe(false);
    expect(isLongContextAgentCall("claude-haiku-5-5", over)).toBe(true);
    expect(isLongContextAgentCall("claude-sonnet-5-5", over)).toBe(false);
    expect(estimateAgentCallCostMicroUsd("claude-haiku-5-5", over)).toBeGreaterThan(
      4 * estimateAgentCallCostMicroUsd("claude-haiku-5-5", under),
    );
  });

  test("validates known models and effort levels", () => {
    expect(isTakeoffAgentModelId(DEFAULT_TAKEOFF_AGENT_MODEL)).toBe(true);
    expect(isTakeoffAgentModelId("claude-sonnet-5-5")).toBe(true);
    expect(isTakeoffAgentModelId("gpt-5")).toBe(false);
    expect(findTakeoffAgentModel("claude-opus-5-5")?.outputUsdPerMillion).toBe(20);
    expect(findTakeoffAgentModel("claude-sonnet-5-5")?.outputUsdPerMillion).toBe(10);
    expect(findTakeoffAgentModel("claude-haiku-5-5")?.outputUsdPerMillion).toBe(0.5);

    expect(isTakeoffAgentEffort("low")).toBe(true);
    expect(isTakeoffAgentEffort("medium")).toBe(true);
    expect(isTakeoffAgentEffort("high")).toBe(true);
    expect(isTakeoffAgentEffort("extreme")).toBe(false);
  });

  test("calculates exact micro-USD costs including cache reads, writes, and Haiku 5.5 tiers", () => {
    // Opus 5.5 (4 / 20 / 0.20 / 5):
    // 100k input ($0.40) + 10k output ($0.20) + 500k cache read ($0.10) + 100k cache write ($0.50) = $1.20
    const cost = estimateAgentCallCostMicroUsd("claude-opus-5-5", {
      inputTokens: 100_000,
      outputTokens: 10_000,
      cacheReadTokens: 500_000,
      cacheCreationTokens: 100_000,
    });
    expect(cost).toBe(1_200_000);

    // Sonnet 5.5 (2 / 10 / 0.10 / 2.50):
    // 500k input ($1.00) + 100k output ($1.00) + 200k cache read ($0.02) + 100k cache write ($0.25) = $2.27
    const sonnetCost = estimateAgentCallCostMicroUsd("claude-sonnet-5-5", {
      inputTokens: 500_000,
      outputTokens: 100_000,
      cacheReadTokens: 200_000,
      cacheCreationTokens: 100_000,
    });
    expect(sonnetCost).toBe(2_270_000);

    // Haiku 5.5 <= 100k total prompt tokens (0.10 / 0.50 / 0.01 / 0.125):
    // 20k input ($0.002) + 60k cache read ($0.0006) + 20k cache write ($0.0025) + 10k output ($0.005) = $0.0101
    expect(
      estimateAgentCallCostMicroUsd("claude-haiku-5-5", {
        inputTokens: 20_000,
        cacheReadTokens: 60_000,
        cacheCreationTokens: 20_000,
        outputTokens: 10_000,
      })
    ).toBe(10_100);

    // Haiku 5.5 > 100k total prompt tokens (0.50 / 2.50 / 0.05 / 0.625):
    // 20,001 input + 60k cache read + 20k cache write = 100,001 prompt tokens
    // 20,001*0.5 + 60,000*0.05 + 20,000*0.625 + 10,000*2.5 = 10000.5 + 3000 + 12500 + 25000 = 50500.5 -> 50501
    expect(
      estimateAgentCallCostMicroUsd("claude-haiku-5-5", {
        inputTokens: 20_001,
        cacheReadTokens: 60_000,
        cacheCreationTokens: 20_000,
        outputTokens: 10_000,
      })
    ).toBe(50_501);

    // Negative values clamp to 0
    expect(
      estimateAgentCallCostMicroUsd("claude-haiku-5-5", {
        inputTokens: -10,
        outputTokens: 1_000,
      })
    ).toBe(500);
  });

  test("converts USD cents to micro-USD and formats pt-BR labels", () => {
    expect(usdCentsToMicroUsd(2500)).toBe(25_000_000);
    expect(formatUsdFromCents(2500)).toBe("US$ 25,00");
    expect(formatUsdFromMicroUsd(1_240_000)).toBe("US$ 1,24");
    expect(formatUsdFromMicroUsd(4_500)).toBe("US$ 0,0045");
  });

  test("derives calendar month in Brasília time (UTC-3)", () => {
    // 2026-12-01 01:30 UTC is 2026-11-30 22:30 BRT -> still 2026-11
    expect(agentMonthKey(Date.UTC(2026, 11, 1, 1, 30))).toBe("2026-11");
    // 2026-12-01 03:00 UTC is 2026-12-01 00:00 BRT -> 2026-12
    expect(agentMonthKey(Date.UTC(2026, 11, 1, 3, 0))).toBe("2026-12");

    expect(isValidAgentMonthKey("2026-11")).toBe(true);
    expect(isValidAgentMonthKey("2026-13")).toBe(false);
    expect(isValidAgentMonthKey("2026-1")).toBe(false);
  });
});
