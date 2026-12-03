import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTranscript } from "../lib/agent/llm/transcript";
import { emptyMemory } from "../lib/agent/memory";
import { emptyProject, type Measurement, type Project } from "../lib/types";

const mocks = vi.hoisted(() => ({
  // Takeoff Web: the memory is the company's there as in the installed app
  web: { on: true },
  rows: [] as Record<string, unknown>[],
  startAgentRunAsUser: vi.fn(),
  finishAgentRunAsUser: vi.fn(),
  reportAgentReviewStatsAsUser: vi.fn(),
  fetchAgentStatusAsUser: vi.fn(),
  fetchAgentMemoryAsUser: vi.fn(),
  addAgentMemoryAsUser: vi.fn(),
  approveAgentMemoryAsUser: vi.fn(),
  removeAgentMemoryAsUser: vi.fn(),
  loadAgentTranscript: vi.fn(),
  saveAgentTranscript: vi.fn(),
  runTakeoffAgentTurn: vi.fn(),
}));

vi.mock("../lib/webHost", async (original) => ({
  ...(await original<typeof import("../lib/webHost")>()),
  isWebMode: () => mocks.web.on,
}));

vi.mock("../lib/account/convex", async (original) => ({
  ...(await original<typeof import("../lib/account/convex")>()),
  startAgentRunAsUser: mocks.startAgentRunAsUser,
  finishAgentRunAsUser: mocks.finishAgentRunAsUser,
  reportAgentReviewStatsAsUser: mocks.reportAgentReviewStatsAsUser,
  fetchAgentStatusAsUser: mocks.fetchAgentStatusAsUser,
  fetchAgentMemoryAsUser: mocks.fetchAgentMemoryAsUser,
  addAgentMemoryAsUser: mocks.addAgentMemoryAsUser,
  approveAgentMemoryAsUser: mocks.approveAgentMemoryAsUser,
  removeAgentMemoryAsUser: mocks.removeAgentMemoryAsUser,
}));

vi.mock("../lib/agent/memoryStore", () => ({
  loadAgentMemory: async () => emptyMemory(),
  saveAgentMemory: async () => undefined,
}));

vi.mock("../lib/agent/llm/transcript", async (original) => ({
  ...(await original<typeof import("../lib/agent/llm/transcript")>()),
  loadAgentTranscript: mocks.loadAgentTranscript,
  saveAgentTranscript: mocks.saveAgentTranscript,
}));

vi.mock("../lib/agent/llm/run", () => ({
  runTakeoffAgentTurn: mocks.runTakeoffAgentTurn,
  createProxyAnthropicModel: vi.fn(),
}));

const { appContext } = await import("../lib/agent/appContext");
const { REVIEW_LESSONS_TASK, reviewLessonsOffer } = await import("../lib/agent/reviewLessons");
const { reviewDigest, unlearnedReview } = await import("../lib/agent/reviewLog");
const { useStore } = await import("./index");
const { reviewLessonViews, selectCanRunAgent } = await import("./agentLessons");

const mark = (id: string, extra: Partial<Measurement> = {}): Measurement => ({
  id,
  itemId: "i1",
  drawingId: "d1",
  page: 0,
  points: [{ x: 10, y: 10 }],
  ai: "suggested",
  ...extra,
});

const transcriptOf = (projectId: string): AgentTranscript => ({
  version: 1,
  projectId,
  lastRunId: "run_of_the_pass",
  messages: [],
  updatedAt: 1,
});

const STATUS = {
  hasPermission: true,
  enabled: true,
  model: "claude-opus-5-5" as const,
  effort: "high" as const,
  maxTurnsPerRun: 40,
  maxTokensPerTurn: 4096,
  promptVersion: "v1",
  autoReviewLessons: false,
  serverReading: false,
  month: "2026-12",
  companyUsedMicroUsd: 0,
  companyBudgetUsdCents: 0,
  userUsedMicroUsd: 0,
  userBudgetUsdCents: 0,
};

/** A takeoff with the agent's suggestions, open in the editor of a signed-in user. */
function open(patch: Partial<Project> = {}) {
  useStore.getState().resetProject({
    ...emptyProject(),
    id: "proj-a",
    name: "Loja Centro",
    drawings: [{ id: "d1", path: null, name: "planta.pdf", pages: [{ scale: null }] }],
    activeDrawingId: "d1",
    items: [
      {
        id: "i1",
        name: "Grelha 400x400",
        kind: "count",
        color: "#fff",
        group: "Geral",
        materialPrice: 0,
        laborPrice: 0,
        wastePct: 0,
      },
    ],
    measurements: [mark("a"), mark("b"), mark("c")],
    ...patch,
  });
  useStore.setState({
    account: {
      status: "signedIn",
      offline: false,
      error: null,
      user: { id: "u1", name: "Ana", email: "ana@rlp.com", roles: ["takeoff"], permissions: [] },
    } as never,
    agentStatus: STATUS,
    agentRunning: false,
    agentError: null,
    agentTranscript: transcriptOf("proj-a"),
    agentMemory: emptyMemory(),
    agentMemorySync: { source: "company", loading: false, saving: false, error: null },
  });
  useStore.getState().closeReviewLessons();
}

const row = (id: string, text: string, status: "proposta" | "ativa") => ({
  id,
  kind: "nota",
  scope: "",
  text,
  target: null,
  image: null,
  status,
  origin: "agente",
  source: "Loja Centro",
  createdAt: 2,
  createdBy: "Ana",
});

/** The model of a lessons run: proposes these lessons through the context it was given. */
function modelProposes(...lessons: string[]) {
  mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
    for (const text of lessons) await opts.ctx.proposeMemory({ kind: "nota", text });
    return { text: "Propus o que a revisão mostrou.", steps: 2, aborted: false };
  });
}

const lessons = () => useStore.getState().agentLessons;
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.web.on = true;
  mocks.rows = [];
  let seq = 0;
  mocks.fetchAgentStatusAsUser.mockResolvedValue(STATUS);
  mocks.finishAgentRunAsUser.mockResolvedValue(undefined);
  mocks.reportAgentReviewStatsAsUser.mockResolvedValue(undefined);
  mocks.saveAgentTranscript.mockResolvedValue(undefined);
  mocks.loadAgentTranscript.mockResolvedValue(transcriptOf("proj-a"));
  mocks.startAgentRunAsUser.mockResolvedValue({
    runId: "run_lessons",
    model: "claude-opus-5-5",
    effort: "high",
    maxTurnsPerRun: 40,
    maxTokensPerTurn: 4096,
    promptVersion: "v1",
    instructionsExtra: "Use padrão hospitalar.",
  });
  mocks.fetchAgentMemoryAsUser.mockImplementation(async () => mocks.rows);
  mocks.addAgentMemoryAsUser.mockImplementation(async (args: { text: string }) => {
    const id = `mem_${++seq}`;
    mocks.rows = [...mocks.rows, row(id, args.text, "proposta")];
    return { id, status: "proposta", added: true };
  });
  mocks.approveAgentMemoryAsUser.mockImplementation(async (id: string) => {
    mocks.rows = mocks.rows.map((r) => (r.id === id ? { ...r, status: "ativa" } : r));
    return null;
  });
  mocks.removeAgentMemoryAsUser.mockImplementation(async (id: string) => {
    mocks.rows = mocks.rows.filter((r) => r.id !== id);
    return null;
  });
  open();
});

describe("what a person decides is recorded as they review", () => {
  it("records the decisions of the review panel on the takeoff, with their undo step", () => {
    useStore.getState().rejectAiSuggestions(["a", "b"]);
    expect(useStore.getState().project.aiReviewLog?.decisions).toMatchObject([
      { kind: "discarded", name: "Grelha 400x400", drawing: "planta.pdf", page: 1, count: 2 },
    ]);
    useStore.getState().acceptAiSuggestions(["c"]);
    expect(unlearnedReview(useStore.getState().project.aiReviewLog)).toEqual({
      decisions: 3,
      corrections: 2,
    });
    // undoing the accept takes its record back, and nothing else
    useStore.getState().undo();
    expect(unlearnedReview(useStore.getState().project.aiReviewLog).decisions).toBe(2);
  });

  it("does not take the agent's own edits for a review", () => {
    appContext.commit((p) => ({
      ...p,
      measurements: p.measurements.map((m) => ({ ...m, repeat: 4 })),
    }));
    expect(useStore.getState().project.measurements[0].repeat).toBe(4);
    expect(useStore.getState().project.aiReviewLog).toBeUndefined();
  });
});

describe("the lessons run", () => {
  it("offers nothing and runs nothing while there is nothing new to learn from", async () => {
    // suggestions still waiting
    useStore.getState().rejectAiSuggestions(["a", "b"]);
    expect(reviewLessonsOffer(useStore.getState().project)).toBeNull();
    await useStore.getState().learnFromReview();
    // a review that corrected a single suggestion
    open();
    useStore.getState().rejectAiSuggestions(["a"]);
    useStore.getState().acceptAiSuggestions();
    expect(reviewLessonsOffer(useStore.getState().project)).toBeNull();
    await useStore.getState().learnFromReview();

    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();
    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
    expect(lessons().status).toBe("idle");
  });

  it("runs as a task of its own: tagged, with the digest, its tools and a fresh context", async () => {
    useStore.getState().rejectAiSuggestions(["a", "b"]);
    useStore.getState().acceptAiSuggestions();
    const reviewed = useStore.getState().project;
    const undoSteps = useStore.getState().past.length;
    expect(reviewLessonsOffer(reviewed)).toEqual({ decisions: 3, corrections: 2 });
    modelProposes("Grelhas de porta não entram no levantamento");

    await useStore.getState().learnFromReview();

    // filed on the ledger as what it is, outside any pass
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledWith({
      takeoffName: "Loja Centro",
      takeoffExternalId: "proj-a",
      purpose: "review_lessons",
    });
    const opts = mocks.runTakeoffAgentTurn.mock.calls[0][0];
    expect(opts.task).toBe(REVIEW_LESSONS_TASK);
    expect(opts.phase).toBeUndefined();
    expect(opts.prompt).toBe(reviewDigest(reviewed));
    expect(opts.history).toEqual([]);
    expect(opts.summary).toBeUndefined();
    expect(opts.instructionsExtra).toBe("Use padrão hospitalar.");
    // its own limit of turns, under the company's
    expect(opts.maxTurns).toBe(REVIEW_LESSONS_TASK.maxTurns);
    expect(mocks.finishAgentRunAsUser).toHaveBeenCalledWith({
      runId: "run_lessons",
      status: "completed",
      errorMessage: undefined,
    });
    // the review of the suggestions stays reported against the run that drew them
    expect(mocks.reportAgentReviewStatsAsUser.mock.calls.map(([args]) => args.runId)).toEqual([
      "run_of_the_pass",
      "run_of_the_pass",
    ]);
    expect(useStore.getState().agentTranscript.lastRunId).toBe("run_of_the_pass");
    // the chat shows the run as a marker, not as a message the user typed
    expect(useStore.getState().agentTranscript.messages[0].phase).toEqual({
      id: "review_lessons",
      label: "Lições da revisão",
      attempt: 1,
    });

    // the lesson is a proposal in the company's memory, on screen to decide
    expect(mocks.addAgentMemoryAsUser).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Grelhas de porta não entram no levantamento",
        proposed: true,
      }),
    );
    expect(lessons()).toMatchObject({ status: "done", decisions: 3, proposed: ["mem_1"] });
    expect(lessons().error).toBeNull();
    expect(reviewLessonViews(lessons(), useStore.getState().agentMemory)).toMatchObject([
      { state: "proposed", entry: { id: "mem_1", status: "proposta" } },
    ]);

    // the decisions are learned from: not offered again, and not an undo step of the user's
    const after = useStore.getState();
    expect(unlearnedReview(after.project.aiReviewLog).decisions).toBe(0);
    expect(reviewLessonsOffer(after.project)).toBeNull();
    expect(after.past).toHaveLength(undoSteps);
    expect(after.dirty).toBe(true);
    await useStore.getState().learnFromReview();
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledTimes(1);
  });

  it("stays learned when the user undoes a decision after the run", async () => {
    useStore.getState().rejectAiSuggestions(["a", "b"]);
    useStore.getState().acceptAiSuggestions();
    modelProposes();
    await useStore.getState().learnFromReview();
    // no pattern is an answer too: nothing proposed, the review learned from
    expect(lessons()).toMatchObject({ status: "done", proposed: [], error: null });

    useStore.getState().undo();
    expect(unlearnedReview(useStore.getState().project.aiReviewLog).decisions).toBe(0);
  });

  it("leaves the decisions to learn from when the run is stopped or fails", async () => {
    useStore.getState().rejectAiSuggestions();
    mocks.runTakeoffAgentTurn.mockResolvedValueOnce({ text: "", steps: 1, aborted: true });
    await useStore.getState().learnFromReview();
    expect(lessons()).toMatchObject({ status: "done", error: "A rodada foi interrompida." });
    expect(reviewLessonsOffer(useStore.getState().project)).not.toBeNull();

    useStore.getState().closeReviewLessons();
    mocks.runTakeoffAgentTurn.mockRejectedValueOnce(new Error("rede fora"));
    await useStore.getState().learnFromReview();
    expect(lessons().status).toBe("done");
    expect(lessons().error).toBeTruthy();
    expect(reviewLessonsOffer(useStore.getState().project)).not.toBeNull();

    // refused before it started (the budget ran out): the reason the agent gave
    useStore.getState().closeReviewLessons();
    mocks.startAgentRunAsUser.mockRejectedValueOnce(
      new ConvexError({ code: "RULE_VIOLATION", message: "Orçamento de IA do mês esgotado" }),
    );
    await useStore.getState().learnFromReview();
    expect(lessons().error).toContain("Orçamento de IA do mês esgotado");
    expect(reviewLessonsOffer(useStore.getState().project)).not.toBeNull();
  });

  it("marks only what the run read: a decision taken meanwhile is still new", async () => {
    open({ measurements: [mark("a"), mark("b")], aiProposals: undefined });
    useStore.getState().rejectAiSuggestions();
    mocks.runTakeoffAgentTurn.mockImplementation(async () => {
      // while the run works the user draws on, and a later pass's suggestion is discarded
      useStore.setState((s) => ({
        project: {
          ...s.project,
          aiReviewLog: {
            decisions: [
              ...(s.project.aiReviewLog?.decisions ?? []),
              { kind: "discarded", subject: "item", name: "Dreno", count: 2 },
            ],
          },
        },
      }));
      return { text: "Nada a propor.", steps: 1, aborted: false };
    });
    await useStore.getState().learnFromReview();
    expect(unlearnedReview(useStore.getState().project.aiReviewLog)).toEqual({
      decisions: 2,
      corrections: 2,
    });
  });

  it("can be dismissed: the decisions are marked without a run", () => {
    useStore.getState().rejectAiSuggestions();
    const undoSteps = useStore.getState().past.length;
    useStore.getState().dismissReviewLessons();
    expect(reviewLessonsOffer(useStore.getState().project)).toBeNull();
    expect(useStore.getState().past).toHaveLength(undoSteps);
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();
  });
});

describe("deciding the lessons a run proposed", () => {
  beforeEach(async () => {
    useStore.getState().rejectAiSuggestions();
    modelProposes("Primeira regra", "Segunda regra");
    await useStore.getState().learnFromReview();
  });

  const views = () =>
    reviewLessonViews(lessons(), useStore.getState().agentMemory).map((v) => [
      v.entry.text,
      v.state,
    ]);

  it("approves and discards through the company's memory", async () => {
    expect(views()).toEqual([
      ["Primeira regra", "proposed"],
      ["Segunda regra", "proposed"],
    ]);
    await useStore.getState().approveReviewLesson("mem_1");
    expect(mocks.approveAgentMemoryAsUser).toHaveBeenCalledWith("mem_1");
    await useStore.getState().discardReviewLesson("mem_2");
    expect(mocks.removeAgentMemoryAsUser).toHaveBeenCalledWith("mem_2");
    expect(views()).toEqual([["Primeira regra", "approved"]]);
  });

  it("shows a lesson the account may not approve as sent for approval", async () => {
    mocks.approveAgentMemoryAsUser.mockRejectedValueOnce(
      new ConvexError({ code: "FORBIDDEN", message: "Você não tem permissão para esta ação" }),
    );
    await useStore.getState().approveReviewLesson("mem_1");
    expect(views()).toEqual([
      ["Primeira regra", "waiting"],
      ["Segunda regra", "proposed"],
    ]);
    expect(useStore.getState().status).toContain("enviada para aprovação");
    // still a proposal in the memory, for someone who can approve
    expect(mocks.rows.map((r) => r.status)).toEqual(["proposta", "proposta"]);
  });

  it("reports any other refusal and leaves the lesson to decide", async () => {
    mocks.approveAgentMemoryAsUser.mockRejectedValueOnce(
      new ConvexError({ code: "NOT_FOUND", message: "Memória não encontrada" }),
    );
    await useStore.getState().approveReviewLesson("mem_1");
    expect(useStore.getState().status).toBe("Memória não encontrada");
    expect(views()[0]).toEqual(["Primeira regra", "proposed"]);
  });
});

describe("the lessons run started by itself", () => {
  const auto = (on: boolean) =>
    useStore.setState({ agentStatus: { ...STATUS, autoReviewLessons: on } });

  it("starts when a person completes the review, where the company turned it on", async () => {
    auto(true);
    modelProposes("Grelhas de porta não entram");
    useStore.getState().rejectAiSuggestions(["a", "b"]);
    await settled();
    // one suggestion still waits: the review is not completed
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();

    useStore.getState().acceptAiSuggestions();
    await settled();
    await vi.waitFor(() => expect(lessons().status).toBe("done"));
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "review_lessons" }),
    );
    expect(lessons().proposed).toEqual(["mem_1"]);
  });

  it("does not start with the setting off, which is the default", async () => {
    auto(false);
    useStore.getState().rejectAiSuggestions();
    await settled();
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();
    // the offer is there for the person to take
    expect(reviewLessonsOffer(useStore.getState().project)).not.toBeNull();
  });

  it("does not start on opening a takeoff reviewed before, nor where the agent cannot run", async () => {
    auto(true);
    useStore.getState().rejectAiSuggestions();
    await vi.waitFor(() => expect(lessons().status).toBe("done"));
    mocks.startAgentRunAsUser.mockClear();

    // the same takeoff, reviewed and never learned from, opened again
    const reviewedLongAgo: Project = {
      ...useStore.getState().project,
      aiReviewLog: {
        decisions: [{ kind: "discarded", subject: "item", name: "Grelha 400x400", count: 4 }],
      },
    };
    useStore.getState().resetProject(reviewedLongAgo);
    useStore.getState().setStatus("aberto");
    await settled();
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();

    // the AI turned off for the company: nothing starts, and nothing is offered either
    open();
    useStore.setState({ agentStatus: { ...STATUS, autoReviewLessons: true, enabled: false } });
    expect(selectCanRunAgent(useStore.getState())).toBe(false);
    useStore.getState().rejectAiSuggestions();
    await settled();
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();
  });
});

describe("selectCanRunAgent", () => {
  it("needs an account with the access, the AI on and budget left", () => {
    expect(selectCanRunAgent(useStore.getState())).toBe(true);
    useStore.setState({ agentStatus: { ...STATUS, hasPermission: false } });
    expect(selectCanRunAgent(useStore.getState())).toBe(false);
    useStore.setState({
      agentStatus: { ...STATUS, userBudgetUsdCents: 100, userUsedMicroUsd: 1_000_000 },
    });
    expect(selectCanRunAgent(useStore.getState())).toBe(false);
    useStore.setState({ agentStatus: null });
    expect(selectCanRunAgent(useStore.getState())).toBe(false);
  });
});
