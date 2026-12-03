import { describe, expect, it } from "vitest";
import { filterDiagnosticRuns } from "./ai-diagnostics-section";
import { formatDurationMs } from "./ai-run-inspector-sheet";
import type { TakeoffAgentDashboardData } from "./ai-usage-section";

type RunRow = TakeoffAgentDashboardData["recentRuns"][number];

function makeRun(id: string, diagnostic: RunRow["diagnostic"]): RunRow {
  return {
    id: id as RunRow["id"],
    userId: "u1" as RunRow["userId"],
    userName: "Usuário",
    month: "2026-11",
    takeoffExternalId: null,
    takeoffName: `Obra ${id}`,
    model: "claude-opus-5-5",
    effort: "high",
    promptVersion: "v1",
    passPhase: null,
    purpose: null,
    passUnit: null,
    maxTurnsPerRun: 60,
    status: "completed",
    turns: 10,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    costMicroUsd: 50_000,
    reviewStats: null,
    errorMessage: null,
    startedAt: 1_770_000_000_000,
    endedAt: 1_770_000_010_000,
    diagnostic,
    lastStopReason: null,
    lastCallStatus: "ok",
    lastCallError: null,
    lastToolsCalled: [],
    lastOutputTokens: 500,
    lastDurationMs: 1200,
  };
}

describe("filterDiagnosticRuns", () => {
  const runs: RunRow[] = [
    makeRun("1", "normal"),
    makeRun("2", "turn_limit"),
    makeRun("3", "max_tokens"),
    makeRun("4", "error"),
    makeRun("5", "refusal"),
    makeRun("6", "aborted"),
    makeRun("7", "stalled"),
  ];

  it("filters issues across turn_limit, max_tokens, error, refusal, and stalled", () => {
    expect(filterDiagnosticRuns(runs, "issues").map((r) => r.id)).toEqual([
      "2",
      "3",
      "4",
      "5",
      "7",
    ]);
  });

  it("groups error and refusal under the error filter", () => {
    expect(filterDiagnosticRuns(runs, "error").map((r) => r.id)).toEqual(["4", "5"]);
  });

  it("filters individual diagnostic codes and all", () => {
    expect(filterDiagnosticRuns(runs, "all")).toHaveLength(7);
    expect(filterDiagnosticRuns(runs, "turn_limit").map((r) => r.id)).toEqual(["2"]);
    expect(filterDiagnosticRuns(runs, "max_tokens").map((r) => r.id)).toEqual(["3"]);
    expect(filterDiagnosticRuns(runs, "normal").map((r) => r.id)).toEqual(["1"]);
  });
});

describe("formatDurationMs", () => {
  it("carries rounded seconds into the minute count without producing 60s", () => {
    expect(formatDurationMs(119_600)).toBe("2m 00s");
    expect(formatDurationMs(59_950)).toBe("1m 00s");
    expect(formatDurationMs(65_400)).toBe("1m 05s");
    expect(formatDurationMs(2_340)).toBe("2,3 s");
    expect(formatDurationMs(450)).toBe("450 ms");
    expect(formatDurationMs(0)).toBe("—");
  });
});
