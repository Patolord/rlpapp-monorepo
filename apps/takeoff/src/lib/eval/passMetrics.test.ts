import { describe, expect, it } from "vitest";
import {
  type EvalPhaseRun,
  emptyUsage,
  parsePhaseSettings,
  phaseTotals,
  sumUsage,
} from "./passMetrics";

const run = (
  phase: EvalPhaseRun["phase"],
  attempt: number,
  extra: Partial<EvalPhaseRun> = {},
): EvalPhaseRun => ({
  ...emptyUsage(),
  phase,
  attempt,
  model: "claude-opus-5-5",
  ended: "completed",
  turns: 5,
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 1000,
  cacheCreationTokens: 50,
  costMicroUsd: 1000,
  durationMs: 2000,
  toolCalls: 3,
  toolsCalled: { view_page: 2, get_takeoff: 1 },
  imagesSent: 2,
  ...extra,
});

describe("what a pass cost, phase by phase", () => {
  it("sums the runs of each phase, in the order of the pass", () => {
    const totals = phaseTotals([
      run("reading", 1, { ended: "turn_limit", model: "claude-haiku-5-5", toolErrors: 2 }),
      run("reading", 2, { compactions: 1 }),
      run("planning", 1),
      run("marking", 1),
      run("checking", 1, { ended: "no_text" }),
      // the check sent the pass back to marking
      run("marking", 2, { toolsCalled: { add_markings: 3 } }),
      run("checking", 2),
    ]);
    expect(totals.map((t) => [t.phase, t.attempts, t.unfinished])).toEqual([
      ["reading", 2, 1],
      ["planning", 1, 0],
      ["marking", 2, 0],
      ["checking", 2, 1],
    ]);
    expect(totals[0]).toMatchObject({
      turns: 10,
      inputTokens: 200,
      outputTokens: 40,
      cacheReadTokens: 2000,
      cacheCreationTokens: 100,
      costMicroUsd: 2000,
      durationMs: 4000,
      toolCalls: 6,
      toolErrors: 2,
      imagesSent: 4,
      compactions: 1,
      toolsCalled: { view_page: 4, get_takeoff: 2 },
      models: ["claude-haiku-5-5", "claude-opus-5-5"],
    });
    expect(totals[2].toolsCalled).toEqual({ view_page: 2, get_takeoff: 1, add_markings: 3 });
    // a phase that never ran is left out
    expect(phaseTotals([run("reading", 1)]).map((t) => t.phase)).toEqual(["reading"]);
    expect(sumUsage([])).toEqual(emptyUsage());
  });
});

describe("per-phase model and effort from the command line", () => {
  it("reads fase=valor lists", () => {
    expect(
      parsePhaseSettings(
        "reading=claude-haiku-5-5, marking=claude-sonnet-5-5",
        "reading=low,checking=medium",
      ),
    ).toEqual({
      reading: { model: "claude-haiku-5-5", effort: "low" },
      marking: { model: "claude-sonnet-5-5" },
      checking: { effort: "medium" },
    });
    expect(parsePhaseSettings()).toEqual({});
    expect(parsePhaseSettings("", " ")).toEqual({});
  });

  it("refuses a phase, a model or an effort that does not exist, saying which flag", () => {
    expect(() => parsePhaseSettings("leitura=claude-haiku-5-5")).toThrow(
      '--phase-model: "leitura=claude-haiku-5-5" não é fase=valor (fases: reading, planning, marking, checking)',
    );
    expect(() => parsePhaseSettings("reading")).toThrow("--phase-model");
    expect(() => parsePhaseSettings("reading=gpt-4")).toThrow(
      "--phase-model: modelo inválido (gpt-4)",
    );
    expect(() => parsePhaseSettings(undefined, "reading=max")).toThrow(
      "--phase-effort: esforço inválido (max): use low, medium ou high",
    );
  });
});
