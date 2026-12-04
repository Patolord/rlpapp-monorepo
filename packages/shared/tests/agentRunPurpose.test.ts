import { describe, expect, test } from "vitest";
import {
  isTakeoffAgentRunPurpose,
  TAKEOFF_AGENT_RUN_PURPOSE_LABELS,
  TAKEOFF_AGENT_RUN_PURPOSES,
  takeoffAgentRunKindLabel,
} from "../src/takeoff/agentRunPurpose";

describe("takeoff agent run purpose", () => {
  test("every purpose has a label in Portuguese", () => {
    for (const purpose of TAKEOFF_AGENT_RUN_PURPOSES) {
      expect(TAKEOFF_AGENT_RUN_PURPOSE_LABELS[purpose].trim()).not.toBe("");
    }
    expect(TAKEOFF_AGENT_RUN_PURPOSE_LABELS.review_lessons).toBe("Lições da revisão");
  });

  test("tells a purpose from a phase id or anything else", () => {
    expect(isTakeoffAgentRunPurpose("review_lessons")).toBe(true);
    expect(isTakeoffAgentRunPurpose("marking")).toBe(false);
    expect(isTakeoffAgentRunPurpose(undefined)).toBe(false);
  });

  test("labels a run by its phase, by what it was for, or not at all", () => {
    expect(takeoffAgentRunKindLabel({ passPhase: "marking", purpose: null })).toBe(
      "Fase: Marcação",
    );
    expect(takeoffAgentRunKindLabel({ passPhase: null, purpose: "review_lessons" })).toBe(
      "Lições da revisão",
    );
    // a message in the chat
    expect(takeoffAgentRunKindLabel({ passPhase: null, purpose: null })).toBeNull();
    expect(takeoffAgentRunKindLabel({})).toBeNull();
  });
});
