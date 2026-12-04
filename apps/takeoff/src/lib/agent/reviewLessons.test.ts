import { describe, expect, it } from "vitest";
import type { AiReviewDecision, Measurement, Project } from "../types";
import { phaseSteps } from "./instructions";
import {
  collectingLessons,
  MAX_REVIEW_LESSONS,
  MIN_CORRECTIONS_TO_LEARN,
  REVIEW_LESSONS_TASK,
  reviewLessonsOffer,
} from "./reviewLessons";
import { markReviewLearned } from "./reviewLog";
import { fakeApp } from "./testContext";
import { AGENT_TOOLS } from "./tools";

const decision = (extra: Partial<AiReviewDecision>): AiReviewDecision => ({
  kind: "discarded",
  subject: "item",
  name: "Grelha 400x400",
  count: 1,
  ...extra,
});

const reviewed = (decisions: AiReviewDecision[], patch: Partial<Project> = {}): Project => ({
  ...fakeApp().project(),
  aiReviewLog: { decisions },
  ...patch,
});

const suggestion: Measurement = {
  id: "m1",
  itemId: "i1",
  drawingId: "d1",
  page: 0,
  points: [{ x: 1, y: 1 }],
  ai: "suggested",
};

describe("reviewLessonsOffer", () => {
  it("offers the decisions not learned from once nothing is pending", () => {
    const project = reviewed([
      decision({ count: 3 }),
      decision({ kind: "edited", change: "line", to: "Difusor" }),
      decision({ kind: "accepted", count: 10 }),
    ]);
    expect(reviewLessonsOffer(project)).toEqual({ decisions: 14, corrections: 4 });
  });

  it("offers nothing while a suggestion still waits", () => {
    const project = reviewed([decision({ count: 5 })], { measurements: [suggestion] });
    expect(reviewLessonsOffer(project)).toBeNull();
    expect(reviewLessonsOffer({ ...project, measurements: [] })).not.toBeNull();
  });

  it("offers nothing for a review that corrected too little to show a pattern", () => {
    // one discarded marking is not a lesson, and neither is accepting everything
    expect(MIN_CORRECTIONS_TO_LEARN).toBe(2);
    expect(reviewLessonsOffer(reviewed([decision({ count: 1 })]))).toBeNull();
    expect(reviewLessonsOffer(reviewed([decision({ kind: "accepted", count: 40 })]))).toBeNull();
    expect(reviewLessonsOffer(fakeApp().project())).toBeNull();
  });

  it("offers nothing again once a run learned from the review, until there is more", () => {
    const project = reviewed([decision({ count: 3 })]);
    const learned = markReviewLearned(project, project.aiReviewLog);
    expect(reviewLessonsOffer(learned)).toBeNull();
    const more: Project = {
      ...learned,
      aiReviewLog: {
        decisions: [
          ...(learned.aiReviewLog?.decisions ?? []),
          decision({ name: "Dreno", count: 2 }),
        ],
      },
    };
    expect(reviewLessonsOffer(more)).toEqual({ decisions: 2, corrections: 2 });
  });
});

describe("the lessons task", () => {
  const names = AGENT_TOOLS.map((t) => t.name);

  it("is offered the memory and read-only tools that exist, and nothing that draws", () => {
    expect([...REVIEW_LESSONS_TASK.tools].sort()).toEqual(
      ["get_memory", "get_takeoff", "list_kits", "propose_memory"].sort(),
    );
    for (const tool of REVIEW_LESSONS_TASK.tools) {
      const found = AGENT_TOOLS.find((t) => t.name === tool);
      expect(found, tool).toBeDefined();
      // the only tool that writes anything is the proposal to the memory
      expect(found?.readOnly, tool).toBe(tool !== "propose_memory");
    }
    expect(REVIEW_LESSONS_TASK.tools).not.toContain("view_page");
    expect(REVIEW_LESSONS_TASK.id).toBe("review_lessons");
    expect(REVIEW_LESSONS_TASK.maxTurns).toBeGreaterThan(MAX_REVIEW_LESSONS);
  });

  it("is told to use only the tools it is offered", () => {
    const prompt = REVIEW_LESSONS_TASK.systemPrompt();
    const named = names.filter((name) => new RegExp(`\\b${name}\\b`).test(prompt));
    expect(named.sort()).toEqual([...REVIEW_LESSONS_TASK.tools].sort());
  });

  it("asks for a handful of general lessons, none without a pattern, no silent contradiction", () => {
    const prompt = REVIEW_LESSONS_TASK.systemPrompt();
    expect(prompt).toContain(`At most ${MAX_REVIEW_LESSONS} lessons`);
    expect(prompt).toContain("A single discarded marking is not a lesson");
    expect(prompt).toContain("Never a note about this job");
    expect(prompt).toContain("propose nothing and say so");
    expect(prompt).toContain("contradict an entry of the memory");
    // not a phase of the pass: none of its steps
    expect(prompt).not.toContain(phaseSteps("marking"));
    expect(prompt).not.toContain("write_handoff");
  });

  it("appends the company's own instructions", () => {
    expect(REVIEW_LESSONS_TASK.systemPrompt("Sempre cite a norma.")).toContain(
      "Sempre cite a norma.",
    );
  });
});

describe("collectingLessons", () => {
  const propose = AGENT_TOOLS.find((t) => t.name === "propose_memory");
  const call = async (ctx: ReturnType<typeof fakeApp>["ctx"], text: string) => {
    await propose?.run({ kind: "nota", text }, ctx);
  };

  it("hands over each lesson proposed, once", async () => {
    const app = fakeApp();
    const seen: string[] = [];
    const ctx = collectingLessons(app.ctx, (stored) => seen.push(stored.id));
    await call(ctx, "Dreno não é escopo nas plantas da construtora X");
    await call(ctx, "Grelhas de porta não entram no levantamento");
    // the same lesson again is the proposal already waiting
    await call(ctx, "Dreno não é escopo nas plantas da construtora X");
    expect(seen).toHaveLength(2);
    expect(app.memory().entries.map((e) => e.status)).toEqual(["proposta", "proposta"]);
  });

  it("does not count a lesson the memory already holds in use", async () => {
    const app = fakeApp();
    app.teach({ kind: "nota", text: "Dreno não é escopo" });
    const seen: string[] = [];
    const ctx = collectingLessons(app.ctx, (stored) => seen.push(stored.id));
    await call(ctx, "Dreno não é escopo");
    expect(seen).toEqual([]);
  });

  it("refuses what goes past the cap of one run, whatever the model was told", async () => {
    const app = fakeApp();
    const seen: string[] = [];
    const ctx = collectingLessons(app.ctx, (stored) => seen.push(stored.id), 2);
    await call(ctx, "Primeira regra");
    await call(ctx, "Segunda regra");
    // the tool answers the model with the reason, as any refusal of the memory
    await expect(call(ctx, "Terceira regra")).rejects.toThrow(/Not stored.*limite de uma rodada/);
    expect(seen).toHaveLength(2);
    expect(app.memory().entries).toHaveLength(2);
  });
});
