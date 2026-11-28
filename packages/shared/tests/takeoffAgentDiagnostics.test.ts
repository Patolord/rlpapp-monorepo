import { describe, expect, it } from "vitest";
import {
  diagnoseTakeoffAgentRun,
  isTakeoffAgentDiagnosticIssue,
  STALLED_RUN_THRESHOLD_MS,
} from "../src/takeoff/agentDiagnostics";

const NOW = 1_770_000_000_000;

describe("diagnoseTakeoffAgentRun", () => {
  it("classifies clean end_turn completion as normal", () => {
    const code = diagnoseTakeoffAgentRun({
      status: "completed",
      turns: 12,
      updatedAt: NOW - 5_000,
      lastCall: { status: "ok", stopReason: "end_turn" },
      now: NOW,
    });
    expect(code).toBe("normal");
    expect(isTakeoffAgentDiagnosticIssue(code)).toBe(false);
  });

  it("classifies completed run whose final call ended with tool_use as turn_limit", () => {
    const code = diagnoseTakeoffAgentRun({
      status: "completed",
      turns: 60,
      updatedAt: NOW - 5_000,
      lastCall: { status: "ok", stopReason: "tool_use" },
      now: NOW,
    });
    expect(code).toBe("turn_limit");
    expect(isTakeoffAgentDiagnosticIssue(code)).toBe(true);
  });

  it("classifies max_tokens truncation as max_tokens", () => {
    const code = diagnoseTakeoffAgentRun({
      status: "completed",
      turns: 9,
      updatedAt: NOW - 5_000,
      lastCall: { status: "ok", stopReason: "max_tokens" },
      now: NOW,
    });
    expect(code).toBe("max_tokens");
    expect(isTakeoffAgentDiagnosticIssue(code)).toBe(true);
  });

  it("classifies run error or call error as error", () => {
    expect(
      diagnoseTakeoffAgentRun({
        status: "error",
        turns: 3,
        updatedAt: NOW - 5_000,
        errorMessage: "Anthropic HTTP 529",
        lastCall: { status: "ok", stopReason: "tool_use" },
        now: NOW,
      }),
    ).toBe("error");

    expect(
      diagnoseTakeoffAgentRun({
        status: "completed",
        turns: 3,
        updatedAt: NOW - 5_000,
        lastCall: { status: "error", stopReason: null, errorMessage: "Stream reset" },
        now: NOW,
      }),
    ).toBe("error");
  });

  it("classifies refusal and context window exceeded as refusal", () => {
    expect(
      diagnoseTakeoffAgentRun({
        status: "completed",
        turns: 4,
        updatedAt: NOW - 5_000,
        lastCall: { status: "ok", stopReason: "model_context_window_exceeded" },
        now: NOW,
      }),
    ).toBe("refusal");
  });

  it("distinguishes active running vs stalled runs", () => {
    expect(
      diagnoseTakeoffAgentRun({
        status: "running",
        turns: 4,
        updatedAt: NOW - 30_000,
        lastCall: { status: "ok", stopReason: "tool_use" },
        now: NOW,
      }),
    ).toBe("running");

    expect(
      diagnoseTakeoffAgentRun({
        status: "running",
        turns: 4,
        updatedAt: NOW - STALLED_RUN_THRESHOLD_MS - 1_000,
        lastCall: null,
        now: NOW,
      }),
    ).toBe("stalled");
  });

  it("classifies aborted and zero-turn completed runs accurately", () => {
    expect(
      diagnoseTakeoffAgentRun({
        status: "aborted",
        turns: 2,
        updatedAt: NOW - 5_000,
        lastCall: { status: "aborted", stopReason: null },
        now: NOW,
      }),
    ).toBe("aborted");

    expect(
      diagnoseTakeoffAgentRun({
        status: "completed",
        turns: 0,
        updatedAt: NOW - 5_000,
        lastCall: null,
        now: NOW,
      }),
    ).toBe("empty_no_calls");
  });
});
