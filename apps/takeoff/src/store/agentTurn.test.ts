import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTranscript } from "../lib/agent/llm/transcript";
import { emptyProject, type Project } from "../lib/types";

const transcriptOf = (
  projectId: string,
  messages: AgentTranscript["messages"] = [],
  updatedAt = 1,
): AgentTranscript => ({
  version: 1,
  projectId,
  lastRunId: null,
  messages,
  updatedAt,
});

const mocks = vi.hoisted(() => ({
  startAgentRunAsUser: vi.fn(),
  finishAgentRunAsUser: vi.fn(),
  reportAgentReviewStatsAsUser: vi.fn(),
  fetchAgentStatusAsUser: vi.fn(),
  loadAgentTranscript: vi.fn(),
  saveAgentTranscript: vi.fn(),
  runTakeoffAgentTurn: vi.fn(),
  createProxyAnthropicModel: vi.fn(),
  summarizeChatMessages: vi.fn(),
  // the editor on the web, where the backend's workflow owns the pass
  web: { on: false },
  startAgentPassAsUser: vi.fn(),
  activeAgentPassAsUser: vi.fn(),
  getAgentPassAsUser: vi.fn(),
  reportAgentPassStateAsUser: vi.fn(),
  reportAgentPassPhaseAsUser: vi.fn(),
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
  createProxyAnthropicModel: mocks.createProxyAnthropicModel,
}));

vi.mock("../lib/agent/llm/compaction", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/agent/llm/compaction")>();
  return {
    ...actual,
    summarizeChatMessages: mocks.summarizeChatMessages,
  };
});

import { useStore } from "./index";

function resetSignedInStore() {
  const proj = { ...emptyProject(), id: "proj-a", name: "Obra A" };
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
    agentPanelOpen: false,
    agentRunning: false,
    agentCurrentRunId: null,
    agentError: null,
    agentTranscript: transcriptOf("stale-other", [], 0),
  });
}

describe("agentTurn: concurrency, cancellation, checkpoints, and project binding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.web.on = false;
    mocks.fetchAgentStatusAsUser.mockResolvedValue(null);
    mocks.finishAgentRunAsUser.mockResolvedValue(undefined);
    mocks.reportAgentReviewStatsAsUser.mockResolvedValue(undefined);
    mocks.saveAgentTranscript.mockResolvedValue(undefined);
    mocks.loadAgentTranscript.mockResolvedValue(transcriptOf("proj-a", [], 0));
    resetSignedInStore();
  });

  it("acquires agentRunning before awaiting transcript load so concurrent sends start only one run", async () => {
    let releaseLoad!: (t: AgentTranscript) => void;
    mocks.loadAgentTranscript.mockReturnValue(
      new Promise<AgentTranscript>((resolve) => {
        releaseLoad = resolve;
      }),
    );
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_1",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockResolvedValue({ text: "ok", steps: 1, aborted: false });

    const first = useStore.getState().sendAgentMessage("Primeiro pedido");
    const second = useStore.getState().sendAgentMessage("Segundo pedido");

    expect(useStore.getState().agentRunning).toBe(true);
    releaseLoad(transcriptOf("proj-a"));

    await Promise.all([first, second]);
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledTimes(1);
    expect(mocks.runTakeoffAgentTurn).toHaveBeenCalledTimes(1);
    expect(useStore.getState().agentRunning).toBe(false);
  });

  it("cancels during startAgentRunAsUser and finishes the allocated run as aborted", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
    });
    let releaseStart!: (meta: unknown) => void;
    mocks.startAgentRunAsUser.mockReturnValue(
      new Promise((resolve) => {
        releaseStart = resolve;
      }),
    );

    const sendPromise = useStore.getState().sendAgentMessage("Analise");
    // Flush microtasks until startAgentRunAsUser is pending.
    await Promise.resolve();
    expect(useStore.getState().agentRunning).toBe(true);

    useStore.getState().stopAgentRun();

    releaseStart({
      runId: "run_aborted_during_start",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    await sendPromise;

    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
    expect(mocks.finishAgentRunAsUser).toHaveBeenCalledWith({
      runId: "run_aborted_during_start",
      status: "aborted",
    });
    expect(useStore.getState().agentRunning).toBe(false);
  });

  it("persists transcript checkpoints before the turn completes", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_3",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });

    let savesDuringRun = 0;
    mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
      // Prompt + placeholder should already be persisted on disk before tools run.
      opts.onToolStart?.({ toolName: "get_takeoff", label: "Lendo takeoff" });
      opts.onToolFinish?.({ toolName: "get_takeoff", isError: false, summary: "Lido" });
      savesDuringRun = mocks.saveAgentTranscript.mock.calls.length;
      return { text: "Feito", steps: 1, aborted: false };
    });

    await useStore.getState().sendAgentMessage("Conte tudo");
    // Initial append save + toolStart + toolFinish before finally.
    expect(savesDuringRun).toBeGreaterThanOrEqual(3);
    expect(mocks.saveAgentTranscript.mock.calls.length).toBeGreaterThan(savesDuringRun);
  });

  it("blocks cross-takeoff reads/writes and review stats when the open project is replaced mid-run", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_switch",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });

    let capturedError: unknown = null;
    mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
      // Simulate user opening another takeoff while the agent is mid-turn.
      const projB = { ...emptyProject(), id: "proj-b", name: "Obra B" };
      useStore.getState().resetProject(projB, null);

      try {
        opts.ctx.commit((p: Project) => ({ ...p, name: "CORROMPIDO" }));
      } catch (e) {
        capturedError = e;
      }
      return { text: "", steps: 1, aborted: Boolean(opts.abortSignal?.aborted) };
    });

    await useStore.getState().sendAgentMessage("Marque a obra A");

    expect(capturedError).toBeInstanceOf(Error);
    expect(useStore.getState().project.id).toBe("proj-b");
    expect(useStore.getState().project.name).toBe("Obra B");
    expect(mocks.finishAgentRunAsUser).toHaveBeenCalledWith({
      runId: "run_switch",
      status: "aborted",
      errorMessage: undefined,
    });
    expect(mocks.reportAgentReviewStatsAsUser).not.toHaveBeenCalled();
  });

  it("auto-opens the structured AI review panel when a completed turn leaves pending suggestions", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
      aiReviewOpen: false,
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_review",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
      opts.ctx.commit((p: Project) => ({
        ...p,
        locations: [{ id: "l1", name: "Sala 1", color: "#2563eb" }],
        zones: [
          {
            id: "z1",
            locationId: "l1",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
              { x: 50, y: 50 },
              { x: 0, y: 50 },
            ],
            ai: "suggested",
          },
        ],
      }));
      return { text: "Sala 1 marcada", steps: 2, aborted: false };
    });

    await useStore.getState().sendAgentMessage("Marque os ambientes");
    expect(useStore.getState().aiReviewOpen).toBe(true);
  });

  it("leaves the review panel closed when the turn ends on a plan waiting for approval", async () => {
    useStore.setState({ agentTranscript: transcriptOf("proj-a"), aiReviewOpen: false });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_plan_wait",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
      // the plan's locations are suggestions too, but the plan is what the user reads first
      opts.ctx.commit((p: Project) => ({
        ...p,
        locations: [{ id: "l1", name: "Sala 1", color: "#2563eb" }],
        zones: [
          {
            id: "z1",
            locationId: "l1",
            drawingId: "d1",
            page: 0,
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
              { x: 50, y: 50 },
            ],
            ai: "suggested",
          },
        ],
        aiWorkflow: {
          inventory: [{ id: "e1", source: "Quadro: VE-01", note: "outra prancha" }],
          checkpoint: { status: "requested", summary: "Plano", requestedAt: 1 },
        },
      }));
      return { text: "Plano pronto para a sua aprovação", steps: 3, aborted: false };
    });

    await useStore.getState().sendAgentMessage("Faça o levantamento");
    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).toBe("requested");
    expect(useStore.getState().aiReviewOpen).toBe(false);
  });

  it("attaches a continuable warning notice when the agent hits maxTurns without final text", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_turns",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 60,
      maxTokensPerTurn: 8192,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockResolvedValue({
      text: "",
      steps: 60,
      aborted: false,
      finishReason: "tool-calls",
      hitTurnLimit: true,
      hitTokenLimit: false,
      lastPromptTokens: 135_000,
    });

    await useStore.getState().sendAgentMessage("Levante o VRF completo");
    const t = useStore.getState().agentTranscript;
    const last = t.messages.at(-1);
    expect(last?.notice?.kind).toBe("warning");
    expect(last?.notice?.canContinue).toBe(true);
    expect(last?.notice?.text).toContain("60 turnos");
    expect(t.lastContextTokens).toBe(135_000);
  });
});
