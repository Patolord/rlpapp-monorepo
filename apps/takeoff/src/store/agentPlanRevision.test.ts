import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTranscript } from "../lib/agent/llm/transcript";
import { emptyProject, type Project } from "../lib/types";

const transcriptOf = (projectId: string): AgentTranscript => ({
  version: 1,
  projectId,
  lastRunId: null,
  messages: [],
  updatedAt: 1,
});

const mocks = vi.hoisted(() => ({
  startAgentRunAsUser: vi.fn(),
  finishAgentRunAsUser: vi.fn(),
  reportAgentReviewStatsAsUser: vi.fn(),
  fetchAgentStatusAsUser: vi.fn(),
  loadAgentTranscript: vi.fn(),
  saveAgentTranscript: vi.fn(),
  runTakeoffAgentTurn: vi.fn(),
  // the editor on the web, where the backend's workflow owns the pass
  web: { on: false },
  startAgentPassAsUser: vi.fn(),
  activeAgentPassAsUser: vi.fn(),
  getAgentPassAsUser: vi.fn(),
  reportAgentPassStateAsUser: vi.fn(),
  reportAgentPassPhaseAsUser: vi.fn(),
  approveAgentPassPlanAsUser: vi.fn(),
  requestAgentPassPlanRevisionAsUser: vi.fn(),
  cancelAgentPassAsUser: vi.fn(),
}));

vi.mock("../lib/webHost", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/webHost")>();
  return { ...actual, isWebMode: () => mocks.web.on };
});

vi.mock("../lib/account/convex", () => ({
  fetchAgentStatusAsUser: mocks.fetchAgentStatusAsUser,
  startAgentRunAsUser: mocks.startAgentRunAsUser,
  finishAgentRunAsUser: mocks.finishAgentRunAsUser,
  reportAgentReviewStatsAsUser: mocks.reportAgentReviewStatsAsUser,
  startAgentPassAsUser: mocks.startAgentPassAsUser,
  activeAgentPassAsUser: mocks.activeAgentPassAsUser,
  getAgentPassAsUser: mocks.getAgentPassAsUser,
  reportAgentPassStateAsUser: mocks.reportAgentPassStateAsUser,
  reportAgentPassPhaseAsUser: mocks.reportAgentPassPhaseAsUser,
  approveAgentPassPlanAsUser: mocks.approveAgentPassPlanAsUser,
  requestAgentPassPlanRevisionAsUser: mocks.requestAgentPassPlanRevisionAsUser,
  cancelAgentPassAsUser: mocks.cancelAgentPassAsUser,
  refusalMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

vi.mock("../lib/agent/llm/transcript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/agent/llm/transcript")>();
  return {
    ...actual,
    loadAgentTranscript: mocks.loadAgentTranscript,
    saveAgentTranscript: mocks.saveAgentTranscript,
  };
});

vi.mock("../lib/agent/llm/run", () => ({
  runTakeoffAgentTurn: mocks.runTakeoffAgentTurn,
  createProxyAnthropicModel: vi.fn(),
}));

import { useStore } from "./index";

/** A takeoff whose plan waits for the user's answer, asked by the built-in or an external agent. */
function withPlanAwaiting(requestedBy: "builtin" | "external") {
  const proj: Project = {
    ...emptyProject(),
    id: "proj-a",
    name: "Obra A",
    aiWorkflow: {
      inventory: [{ id: "e1", source: "Quadro: VE-01", note: "outra prancha" }],
      handoffs: { reading: "Carimbo: 1:50." },
      checkpoint: { status: "requested", summary: "Plano", requestedAt: 1, requestedBy },
    },
  };
  useStore.getState().resetProject(proj, null);
  useStore.setState({
    account: {
      status: "signedIn",
      offline: false,
      user: {
        id: "u1",
        name: "Ana",
        email: "ana@rlp.com",
        roles: ["takeoff"],
        permissions: ["takeoff.use", "takeoff.agente"],
      },
    } as never,
    agentRunning: false,
    agentCompacting: false,
    agentPassActive: false,
    agentError: null,
    agentTranscript: transcriptOf("proj-a"),
  });
}

/** The backend's pass that waits for the answer to its plan. */
const passAwaitingAnswer = {
  id: "pass_1",
  status: "awaiting_approval",
  instruction: { seq: 4, kind: "approval" },
  expects: "planApproval",
  errorMessage: null,
};

describe("sending the agent's plan back with adjustments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.web.on = false;
    mocks.fetchAgentStatusAsUser.mockResolvedValue(null);
    mocks.finishAgentRunAsUser.mockResolvedValue(undefined);
    mocks.reportAgentReviewStatsAsUser.mockResolvedValue(undefined);
    mocks.saveAgentTranscript.mockResolvedValue(undefined);
    mocks.loadAgentTranscript.mockResolvedValue(transcriptOf("proj-a"));
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_plan",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    // a run the user stops at once: the pass ends there, after one phase
    mocks.runTakeoffAgentTurn.mockResolvedValue({ text: "", steps: 1, aborted: true });
  });

  it("reopens the plan with the feedback and runs the planning phase with it", async () => {
    withPlanAwaiting("builtin");
    expect(await useStore.getState().requestAgentPlanRevision("  Falta o térreo.  ")).toBe(true);
    const workflow = useStore.getState().project.aiWorkflow;
    expect(workflow?.checkpoint).toBeUndefined();
    expect(workflow?.planRevision).toMatchObject({ feedback: "Falta o térreo.", summary: "Plano" });

    await vi.waitFor(() => expect(mocks.runTakeoffAgentTurn).toHaveBeenCalled());
    await vi.waitFor(() => expect(useStore.getState().agentPassActive).toBe(false));
    const turn = mocks.runTakeoffAgentTurn.mock.calls[0][0];
    expect(turn.phase).toMatchObject({ id: "planning" });
    expect(turn.history).toEqual([]);
    expect(turn.prompt).toContain("Falta o térreo.");
    expect(turn.prompt).toContain("Plano que ele recebeu:\nPlano");
    // nothing was approved on the way
    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).not.toBe("approved");
  });

  it("leaves an external agent's plan alone, and asks nothing with no feedback or under a run", async () => {
    withPlanAwaiting("external");
    expect(await useStore.getState().requestAgentPlanRevision("Falta o térreo")).toBe(false);
    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).toBe("requested");

    withPlanAwaiting("builtin");
    expect(await useStore.getState().requestAgentPlanRevision("   ")).toBe(false);
    useStore.setState({ agentPassActive: true });
    expect(await useStore.getState().requestAgentPlanRevision("Falta o térreo")).toBe(false);
    useStore.setState({ agentPassActive: false, agentRunning: true });
    expect(await useStore.getState().requestAgentPlanRevision("Falta o térreo")).toBe(false);

    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).toBe("requested");
    expect(useStore.getState().project.aiWorkflow?.planRevision).toBeUndefined();
    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
  });

  it("on the web, tells the backend's pass and goes on with the same one", async () => {
    mocks.web.on = true;
    withPlanAwaiting("builtin");
    mocks.activeAgentPassAsUser.mockResolvedValue(passAwaitingAnswer);
    mocks.requestAgentPassPlanRevisionAsUser.mockResolvedValue(null);
    mocks.reportAgentPassStateAsUser.mockResolvedValue(null);
    mocks.reportAgentPassPhaseAsUser.mockResolvedValue(null);
    // the workflow answers the planning state with one more run of that phase
    mocks.getAgentPassAsUser.mockResolvedValue({
      id: "pass_1",
      status: "running",
      instruction: { seq: 5, kind: "run", phase: "planning", attempt: 1 },
      expects: "phaseReport",
      errorMessage: null,
    });

    expect(await useStore.getState().requestAgentPlanRevision("A escala é 1:75.")).toBe(true);
    await vi.waitFor(() => expect(mocks.reportAgentPassPhaseAsUser).toHaveBeenCalled());
    await vi.waitFor(() => expect(useStore.getState().agentPassActive).toBe(false));

    expect(mocks.requestAgentPassPlanRevisionAsUser).toHaveBeenCalledTimes(1);
    expect(mocks.requestAgentPassPlanRevisionAsUser).toHaveBeenCalledWith(
      "pass_1",
      "A escala é 1:75.",
    );
    // the same pass: no approval, no cancel, no new pass
    expect(mocks.approveAgentPassPlanAsUser).not.toHaveBeenCalled();
    expect(mocks.cancelAgentPassAsUser).not.toHaveBeenCalled();
    expect(mocks.startAgentPassAsUser).not.toHaveBeenCalled();
    expect(mocks.reportAgentPassStateAsUser).toHaveBeenCalledWith("pass_1", {
      kind: "phase",
      phase: "planning",
      missing: expect.arrayContaining([expect.stringContaining("sent the plan back")]),
    });
    // the run is filed under that pass, and reported to it
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ passId: "pass_1", passPhase: "planning" }),
    );
    expect(mocks.reportAgentPassPhaseAsUser).toHaveBeenCalledWith(
      "pass_1",
      5,
      expect.objectContaining({ status: "aborted" }),
    );
    expect(mocks.runTakeoffAgentTurn.mock.calls[0][0].prompt).toContain("A escala é 1:75.");
  });

  it("on the web, an approval carries what the plan held to the backend's pass", async () => {
    mocks.web.on = true;
    withPlanAwaiting("builtin");
    mocks.activeAgentPassAsUser.mockResolvedValue(passAwaitingAnswer);
    mocks.approveAgentPassPlanAsUser.mockResolvedValue(null);
    mocks.reportAgentPassStateAsUser.mockResolvedValue(null);
    mocks.reportAgentPassPhaseAsUser.mockResolvedValue(null);
    mocks.getAgentPassAsUser.mockResolvedValue({
      id: "pass_1",
      status: "running",
      instruction: { seq: 5, kind: "run", phase: "checking", attempt: 1 },
      expects: "phaseReport",
      errorMessage: null,
    });

    useStore.getState().approveAgentPlan();
    await vi.waitFor(() => expect(mocks.reportAgentPassPhaseAsUser).toHaveBeenCalled());
    await vi.waitFor(() => expect(useStore.getState().agentPassActive).toBe(false));

    expect(mocks.approveAgentPassPlanAsUser).toHaveBeenCalledWith("pass_1", {
      summary: "Plano",
      locations: 0,
      disciplines: 0,
      inventory: 1,
      notes: 1,
    });
    expect(mocks.requestAgentPassPlanRevisionAsUser).not.toHaveBeenCalled();
  });
});
