import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "@rlpapp/shared/takeoff/agentModels";
import { describe, expect, test } from "vitest";

import {
  draftToSettings,
  parseBudgetUsdCents,
  settingsToDraft,
  validateAiSettingsDraft,
} from "./ai-settings-card";
import { recentMonthOptions } from "./ai-usage-section";

describe("ai-settings-card budget validation", () => {
  test("parseBudgetUsdCents rejects empty, negative, non-finite, and oversized values", () => {
    expect(parseBudgetUsdCents("")).toBeNull();
    expect(parseBudgetUsdCents("   ")).toBeNull();
    expect(parseBudgetUsdCents("-1")).toBeNull();
    expect(parseBudgetUsdCents("-0.01")).toBeNull();
    expect(parseBudgetUsdCents("abc")).toBeNull();
    expect(parseBudgetUsdCents("Infinity")).toBeNull();
    expect(parseBudgetUsdCents("NaN")).toBeNull();
    expect(parseBudgetUsdCents("999999999")).toBeNull();
  });

  test("parseBudgetUsdCents keeps explicit 0 as unlimited and parses pt-BR decimals", () => {
    expect(parseBudgetUsdCents("0")).toBe(0);
    expect(parseBudgetUsdCents("0.00")).toBe(0);
    expect(parseBudgetUsdCents("0,00")).toBe(0);
    expect(parseBudgetUsdCents("125,50")).toBe(12_550);
    expect(parseBudgetUsdCents("40")).toBe(4_000);
  });

  test("validateAiSettingsDraft and draftToSettings refuse invalid budgets instead of coercing to 0", () => {
    const base = settingsToDraft(DEFAULT_TAKEOFF_AGENT_SETTINGS);

    const invalidEmpty = validateAiSettingsDraft({ ...base, companyBudgetUsd: "" });
    expect(invalidEmpty.ok).toBe(false);
    expect(invalidEmpty.errors.companyBudgetUsd).toBeTruthy();
    expect(invalidEmpty.errors.userBudgetUsd).toBeUndefined();
    expect(() => draftToSettings({ ...base, companyBudgetUsd: "" })).toThrow();

    const invalidNegative = validateAiSettingsDraft({ ...base, userBudgetUsd: "-5" });
    expect(invalidNegative.ok).toBe(false);
    expect(invalidNegative.errors.userBudgetUsd).toBeTruthy();

    const explicitUnlimited = validateAiSettingsDraft({
      ...base,
      companyBudgetUsd: "0",
      userBudgetUsd: "0",
    });
    expect(explicitUnlimited.ok).toBe(true);
    if (explicitUnlimited.ok) {
      expect(explicitUnlimited.settings.monthlyCompanyBudgetUsdCents).toBe(0);
      expect(explicitUnlimited.settings.monthlyUserBudgetUsdCents).toBe(0);
    }
  });

  test("recentMonthOptions steps backwards across year boundaries", () => {
    expect(recentMonthOptions("2026-02", 4)).toEqual([
      "2026-02",
      "2026-01",
      "2025-12",
      "2025-11",
    ]);
  });
});
