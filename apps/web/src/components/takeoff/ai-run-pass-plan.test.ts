import { describe, expect, it } from "vitest";
import { approvedPlanCounts, hasPassPlanHistory, type RunPassPlan } from "./ai-run-pass-plan";

const plan = (over: Partial<RunPassPlan> = {}): RunPassPlan => ({
  approvedAt: null,
  approvedPlan: null,
  revisions: 0,
  lastRevisionFeedback: null,
  lastRevisionAt: null,
  ...over,
});

describe("approvedPlanCounts", () => {
  it("says what the approved plan held, singular and plural", () => {
    expect(
      approvedPlanCounts({ summary: "Plano", locations: 1, disciplines: 2, inventory: 14, notes: 3 }),
    ).toBe("1 local · 2 disciplinas · 14 linhas de inventário · 3 deixadas de fora com nota");
    expect(
      approvedPlanCounts({ summary: "Plano", locations: 2, disciplines: 1, inventory: 1, notes: 1 }),
    ).toBe("2 locais · 1 disciplina · 1 linha de inventário · 1 deixada de fora com nota");
  });

  it("leaves the notes out when every entry has a line", () => {
    expect(
      approvedPlanCounts({ summary: "Plano", locations: 0, disciplines: 1, inventory: 2, notes: 0 }),
    ).toBe("0 locais · 1 disciplina · 2 linhas de inventário");
  });
});

describe("hasPassPlanHistory", () => {
  it("shows the plan only for a pass whose plan was answered", () => {
    // a run outside a pass, and a pass still on its way to the plan
    expect(hasPassPlanHistory(null)).toBe(false);
    expect(hasPassPlanHistory(plan())).toBe(false);
    expect(hasPassPlanHistory(plan({ approvedAt: 10 }))).toBe(true);
    // sent back and not approved yet
    expect(hasPassPlanHistory(plan({ revisions: 1, lastRevisionFeedback: "Falta o térreo" }))).toBe(
      true,
    );
  });
});
