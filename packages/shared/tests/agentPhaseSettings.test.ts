import { describe, expect, test } from "vitest";
import { DEFAULT_TAKEOFF_AGENT_SETTINGS } from "../src/takeoff/agentModels";
import { TAKEOFF_PASS_PHASE_IDS } from "../src/takeoff/agentPass";
import {
  countTakeoffAgentPhaseOverrides,
  normalizeTakeoffAgentPhaseOverrides,
  resolveTakeoffAgentRunSettings,
} from "../src/takeoff/agentPhaseSettings";

const company = {
  ...DEFAULT_TAKEOFF_AGENT_SETTINGS,
  model: "claude-opus-5-5" as const,
  effort: "high" as const,
  maxTurnsPerRun: 60,
};

describe("resolveTakeoffAgentRunSettings", () => {
  test("with no overrides every phase and the free chat get the company's values", () => {
    const expected = { model: "claude-opus-5-5", effort: "high", maxTurnsPerRun: 60 };
    expect(resolveTakeoffAgentRunSettings(company)).toEqual(expected);
    expect(resolveTakeoffAgentRunSettings(company, null)).toEqual(expected);
    for (const phase of TAKEOFF_PASS_PHASE_IDS) {
      expect(resolveTakeoffAgentRunSettings(company, phase)).toEqual(expected);
      expect(resolveTakeoffAgentRunSettings({ ...company, phaseOverrides: {} }, phase)).toEqual(
        expected,
      );
    }
  });

  test("a phase takes what it sets and the company's value for the rest", () => {
    const settings = {
      ...company,
      phaseOverrides: {
        reading: { model: "claude-haiku-5-5" as const, effort: "low" as const },
        marking: { maxTurnsPerRun: 120 },
      },
    };
    expect(resolveTakeoffAgentRunSettings(settings, "reading")).toEqual({
      model: "claude-haiku-5-5",
      effort: "low",
      maxTurnsPerRun: 60,
    });
    expect(resolveTakeoffAgentRunSettings(settings, "marking")).toEqual({
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 120,
    });
    // a phase with nothing set
    expect(resolveTakeoffAgentRunSettings(settings, "planning")).toEqual({
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 60,
    });
  });

  test("a run outside a pass ignores every override", () => {
    const settings = {
      ...company,
      phaseOverrides: Object.fromEntries(
        TAKEOFF_PASS_PHASE_IDS.map((id) => [
          id,
          { model: "claude-haiku-5-5" as const, effort: "low" as const, maxTurnsPerRun: 5 },
        ]),
      ),
    };
    expect(resolveTakeoffAgentRunSettings(settings)).toEqual({
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 60,
    });
  });
});

describe("normalizeTakeoffAgentPhaseOverrides", () => {
  test("keeps what is valid and drops what the proxy could not use", () => {
    expect(
      normalizeTakeoffAgentPhaseOverrides({
        reading: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 30 },
        planning: { model: "gpt-5", effort: "extreme", maxTurnsPerRun: 0 },
        marking: { model: "modelo-aposentado", maxTurnsPerRun: 150 },
        checking: { maxTurnsPerRun: 12.5 },
        // not a phase of the pass
        review: { model: "claude-haiku-5-5" },
      }),
    ).toEqual({
      reading: { model: "claude-haiku-5-5", effort: "low", maxTurnsPerRun: 30 },
      marking: { maxTurnsPerRun: 150 },
    });
  });

  test("nothing set is no overrides at all", () => {
    expect(normalizeTakeoffAgentPhaseOverrides(undefined)).toBeUndefined();
    expect(normalizeTakeoffAgentPhaseOverrides(null)).toBeUndefined();
    expect(normalizeTakeoffAgentPhaseOverrides({})).toBeUndefined();
    expect(normalizeTakeoffAgentPhaseOverrides({ reading: {}, marking: undefined })).toBeUndefined();
  });
});

describe("countTakeoffAgentPhaseOverrides", () => {
  test("counts the phases that set at least one value", () => {
    expect(countTakeoffAgentPhaseOverrides(undefined)).toBe(0);
    expect(countTakeoffAgentPhaseOverrides({ reading: {} })).toBe(0);
    expect(
      countTakeoffAgentPhaseOverrides({
        reading: { effort: "low" },
        planning: {},
        checking: { maxTurnsPerRun: 20 },
      }),
    ).toBe(2);
  });
});
