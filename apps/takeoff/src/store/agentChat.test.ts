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

describe("agentChat store concurrency, cancellation, checkpoints, and project binding", () => {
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

  it("prevents a stale transcript load from overwriting messages appended by sendAgentMessage", async () => {
    useStore.setState({
      agentTranscript: transcriptOf("proj-a"),
    });
    let releaseStaleLoad!: (t: AgentTranscript) => void;
    mocks.loadAgentTranscript.mockReturnValueOnce(
      new Promise<AgentTranscript>((resolve) => {
        releaseStaleLoad = resolve;
      }),
    );
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_2",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockImplementation(async (opts) => {
      opts.onTextDelta?.("Resposta nova");
      return { text: "Resposta nova", steps: 1, aborted: false };
    });

    const staleLoad = useStore.getState().loadAgentTranscriptForProject("proj-a");
    await useStore.getState().sendAgentMessage("Mensagem nova");

    // Stale disk snapshot arrives AFTER sendAgentMessage appended messages.
    releaseStaleLoad(
      transcriptOf("proj-a", [{ id: "old", role: "user", text: "Antiga", createdAt: 1 }]),
    );
    await staleLoad;

    const texts = useStore.getState().agentTranscript.messages.map((m) => m.text);
    expect(texts).toEqual(["Mensagem nova", "Resposta nova"]);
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

  it("ends the pass on request, keeping what was marked, but not under a run", () => {
    const proj: Project = {
      ...emptyProject(),
      id: "proj-a",
      name: "Obra A",
      aiWorkflow: { inventory: [{ id: "e1", source: "Quadro: VE-01", note: "outra prancha" }] },
    };
    useStore.getState().resetProject(proj, null);
    useStore.setState({ agentRunning: true });
    useStore.getState().endAgentPass();
    expect(useStore.getState().project.aiWorkflow).toBeDefined();
    // nor between two phases of a pass the app is driving: the next phase would run ungated
    useStore.setState({ agentRunning: false, agentPassActive: true });
    useStore.getState().endAgentPass();
    expect(useStore.getState().project.aiWorkflow).toBeDefined();
    useStore.setState({ agentPassActive: false });
    useStore.getState().endAgentPass();
    expect(useStore.getState().project.aiWorkflow).toBeUndefined();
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

  it("compacts older chat messages via LLM summarization and resets measured context tokens", async () => {
    const msgs = Array.from({ length: 8 }, (_, i) => ({
      id: `m${i}`,
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `Mensagem ${i}`,
      createdAt: i * 1000,
    }));
    useStore.setState({
      agentTranscript: {
        ...transcriptOf("proj-a", msgs, 8000),
        lastContextTokens: 150_000,
      },
    });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_compact",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 60,
      maxTokensPerTurn: 8192,
      promptVersion: "v1",
    });
    mocks.createProxyAnthropicModel.mockReturnValue({} as never);
    mocks.summarizeChatMessages.mockResolvedValue({
      summary: "- VRF principal lançado\n- Faltam ramais do pavimento 2",
      usedFallback: false,
    });

    const ok = await useStore.getState().compactAgentConversation();
    expect(ok).toBe(true);
    const next = useStore.getState().agentTranscript;
    expect(next.summary).toContain("Faltam ramais");
    expect(next.compactedCount).toBe(4);
    expect(next.messages).toHaveLength(4);
    expect(next.lastContextTokens).toBeUndefined();
    expect(mocks.finishAgentRunAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run_compact", status: "completed" }),
    );
  });

  const withPlanAwaiting = (requestedBy: "builtin" | "external") => {
    const proj: Project = {
      ...emptyProject(),
      id: "proj-a",
      name: "Obra A",
      aiWorkflow: {
        inventory: [{ id: "e1", source: "Quadro: VE-01", note: "outra prancha" }],
        checkpoint: { status: "requested", summary: "Plano", requestedAt: 1, requestedBy },
      },
    };
    useStore.getState().resetProject(proj, null);
    useStore.setState({ agentTranscript: transcriptOf("proj-a") });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_plan",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockResolvedValue({ text: "ok", steps: 1, aborted: false });
  };

  it("goes on with the pass when the user approves the plan the built-in agent asked for", async () => {
    withPlanAwaiting("builtin");
    useStore.getState().approveAgentPlan();
    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).toBe("approved");
    await vi.waitFor(() => expect(useStore.getState().agentPassActive).toBe(false));
    // the inventory has no gap (its entry carries a note), so the pass goes to the last phase:
    // a turn of its own, with that phase's tools and none of the chat's history
    const first = mocks.runTakeoffAgentTurn.mock.calls[0][0];
    expect(first.phase).toMatchObject({ id: "checking" });
    expect(first.history).toEqual([]);
    expect(first.prompt).toContain("Conferência (checking)");
    expect(first.prompt).toContain("Plano aprovado pelo usuário:\nPlano");
    expect(useStore.getState().agentRunning).toBe(false);
  });

  it("drives a pass from the button: starts it, runs the phase and stops when it is stuck", async () => {
    useStore.setState({ agentTranscript: transcriptOf("proj-a"), aiReviewOpen: false });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_pass",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    // a model that does nothing: the reading never closes
    mocks.runTakeoffAgentTurn.mockResolvedValue({ text: "ok", steps: 1, aborted: false });

    await useStore.getState().runAgentPass();
    // the pass exists from the first call, so the plan gate holds even if the model strays
    expect(useStore.getState().project.aiWorkflow).toEqual({ inventory: [] });
    const turns = mocks.runTakeoffAgentTurn.mock.calls.map((c) => c[0]);
    expect(turns).toHaveLength(4);
    expect(turns.every((t) => t.phase.id === "reading" && t.history.length === 0)).toBe(true);
    expect(turns[0].phase.tools).not.toContain("add_markings");
    expect(turns[1].prompt).toContain("2ª rodada");

    const { agentTranscript, agentPassActive, agentPassPhase } = useStore.getState();
    expect(agentPassActive).toBe(false);
    expect(agentPassPhase).toBeNull();
    const users = agentTranscript.messages.filter((m) => m.role === "user");
    expect(users.every((m) => m.phase?.id === "reading")).toBe(true);
    expect(users.map((m) => m.phase?.attempt)).toEqual([1, 2, 3, 4]);
    expect(agentTranscript.messages.at(-1)?.notice).toMatchObject({
      kind: "warning",
      canContinue: true,
      text: expect.stringContaining("A fase Leitura não terminou"),
    });
  });

  it("stops the pass when the user stops the phase that is running", async () => {
    useStore.setState({ agentTranscript: transcriptOf("proj-a") });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_pass_stop",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    mocks.runTakeoffAgentTurn.mockImplementation(async () => {
      useStore.getState().stopAgentRun();
      return { text: "", steps: 1, aborted: true };
    });
    await useStore.getState().runAgentPass();
    expect(mocks.runTakeoffAgentTurn).toHaveBeenCalledTimes(1);
    expect(useStore.getState().agentPassActive).toBe(false);
  });

  it("on the web, Stop ends a pass that waits for the backend and closes it there", async () => {
    mocks.web.on = true;
    useStore.setState({ agentTranscript: transcriptOf("proj-a") });
    mocks.activeAgentPassAsUser.mockResolvedValue(null);
    mocks.startAgentPassAsUser.mockResolvedValue({ passId: "pass_1" });
    mocks.reportAgentPassStateAsUser.mockResolvedValue(null);
    mocks.cancelAgentPassAsUser.mockResolvedValue(null);
    // a workflow that never decides: the editor would wait for it until the timeout
    mocks.getAgentPassAsUser.mockResolvedValue({
      id: "pass_1",
      status: "running",
      instruction: null,
      expects: null,
      errorMessage: null,
    });

    const pass = useStore.getState().runAgentPass();
    await vi.waitFor(() => expect(mocks.getAgentPassAsUser).toHaveBeenCalled());
    expect(useStore.getState().agentPassActive).toBe(true);
    useStore.getState().stopAgentRun();
    await pass;

    expect(mocks.reportAgentPassStateAsUser).toHaveBeenCalledWith("pass_1", {
      kind: "phase",
      phase: "reading",
      missing: expect.any(Array),
    });
    expect(mocks.cancelAgentPassAsUser).toHaveBeenCalledWith("pass_1");
    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
    // the user asked for it: nothing to report
    expect(useStore.getState().agentError).toBeNull();
    expect(useStore.getState().agentPassActive).toBe(false);
  });

  it("on the web, starts no pass on top of one another tab is driving now", async () => {
    mocks.web.on = true;
    useStore.setState({ agentTranscript: transcriptOf("proj-a") });
    // another tab's pass, in the middle of a phase, with a model call a moment ago
    mocks.activeAgentPassAsUser.mockResolvedValue({
      id: "pass_other_tab",
      status: "running",
      instruction: { seq: 2, kind: "run", phase: "marking", attempt: 1 },
      expects: "phaseReport",
      errorMessage: null,
      lastActivityAt: Date.now() - 5000,
    });

    await useStore.getState().runAgentPass();

    expect(mocks.activeAgentPassAsUser).toHaveBeenCalledWith("proj-a");
    expect(useStore.getState().agentError).toContain("em andamento em outra aba ou sessão");
    // that pass is left as it is, and nothing of a pass begins on this takeoff
    expect(mocks.startAgentPassAsUser).not.toHaveBeenCalled();
    expect(mocks.cancelAgentPassAsUser).not.toHaveBeenCalled();
    expect(mocks.reportAgentPassStateAsUser).not.toHaveBeenCalled();
    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
    expect(useStore.getState().project.aiWorkflow).toBeUndefined();
    expect(useStore.getState().agentPassActive).toBe(false);
  });

  it("on the web, takes over a pass that a closed tab left running", async () => {
    mocks.web.on = true;
    useStore.setState({ agentTranscript: transcriptOf("proj-a") });
    // the same pass, with no sign of life for an hour: nobody is driving it
    mocks.activeAgentPassAsUser.mockResolvedValue({
      id: "pass_closed_tab",
      status: "running",
      instruction: { seq: 2, kind: "run", phase: "marking", attempt: 1 },
      expects: null,
      errorMessage: null,
      lastActivityAt: Date.now() - 3_600_000,
    });
    mocks.startAgentPassAsUser.mockResolvedValue({ passId: "pass_1" });
    mocks.reportAgentPassStateAsUser.mockResolvedValue(null);
    mocks.cancelAgentPassAsUser.mockResolvedValue(null);
    mocks.getAgentPassAsUser.mockResolvedValue({
      id: "pass_1",
      status: "running",
      instruction: null,
      expects: null,
      errorMessage: null,
    });

    const pass = useStore.getState().runAgentPass();
    await vi.waitFor(() => expect(mocks.getAgentPassAsUser).toHaveBeenCalled());
    // the abandoned pass was ended and this tab's own began
    expect(mocks.cancelAgentPassAsUser).toHaveBeenCalledWith("pass_closed_tab");
    expect(mocks.startAgentPassAsUser).toHaveBeenCalledTimes(1);
    expect(useStore.getState().agentError).toBeNull();
    useStore.getState().stopAgentRun();
    await pass;
  });

  /** A takeoff with an approved plan over two disciplines, nothing marked yet. */
  const withTwoDisciplinesPlanned = () => {
    const line = (id: string, name: string, system: string) => ({
      id,
      name,
      kind: "count" as const,
      color: "#000",
      group: "Geral",
      materialPrice: 0,
      laborPrice: 0,
      wastePct: 0,
      system,
    });
    const proj: Project = {
      ...emptyProject(),
      id: "proj-a",
      name: "Obra A",
      items: [line("i1", "Grelha 400x400", "Exaustão"), line("i2", "Difusor 300x300", "Infra AC")],
      aiWorkflow: {
        inventory: [
          { id: "e1", source: "Quadro: grelha (x2)", itemId: "i1", quantity: 2 },
          { id: "e2", source: "Quadro: difusor", itemId: "i2", quantity: 1 },
        ],
        handoffs: { reading: "Lido." },
        checkpoint: { status: "approved", summary: "Plano", requestedAt: 1, approvedAt: 2 },
      },
    };
    useStore.getState().resetProject(proj, null);
    useStore.setState({ agentTranscript: transcriptOf("proj-a"), aiReviewOpen: false });
    mocks.startAgentRunAsUser.mockResolvedValue({
      runId: "run_unit",
      model: "claude-opus-5-5",
      effort: "high",
      maxTurnsPerRun: 10,
      maxTokensPerTurn: 4096,
      promptVersion: "v1",
    });
    // a model that marks nothing: the unit never gets done
    mocks.runTakeoffAgentTurn.mockResolvedValue({ text: "ok", steps: 1, aborted: false });
  };

  it("runs the marking for one unit at a time, and says which unit got the pass stuck", async () => {
    withTwoDisciplinesPlanned();
    await useStore.getState().runAgentPass();

    // the first discipline used the runs of one unit; the second was never reached
    const turns = mocks.runTakeoffAgentTurn.mock.calls.map((c) => c[0]);
    expect(turns).toHaveLength(4);
    expect(turns.every((t) => t.phase.id === "marking" && t.history.length === 0)).toBe(true);
    expect(turns[0].prompt).toContain("Unidade de marcação desta conversa: Exaustão");
    expect(turns[0].prompt).toContain("(ainda em aberto: Infra AC)");
    expect(turns[0].prompt).not.toContain("Difusor");
    expect(turns[1].prompt).toContain("2ª rodada desta unidade");
    const { agentTranscript } = useStore.getState();
    const users = agentTranscript.messages.filter((m) => m.role === "user");
    // the marker of each run in the chat names the unit
    expect(users.map((m) => m.phase?.label)).toEqual(Array(4).fill("Marcação · Exaustão"));
    expect(users.map((m) => m.phase?.attempt)).toEqual([1, 2, 3, 4]);
    expect(agentTranscript.messages.at(-1)?.notice).toMatchObject({
      kind: "warning",
      canContinue: true,
      text: expect.stringContaining(
        "A marcação de Exaustão não terminou depois de 4 rodadas. Falta: Grelha 400x400",
      ),
    });
  });

  it("on the web, files the run of a unit under the pass with the phase and the unit", async () => {
    mocks.web.on = true;
    withTwoDisciplinesPlanned();
    const unit = { id: "d:exaustao", label: "Exaustão" };
    mocks.activeAgentPassAsUser.mockResolvedValue(null);
    mocks.startAgentPassAsUser.mockResolvedValue({ passId: "pass_1" });
    mocks.reportAgentPassStateAsUser.mockResolvedValue(null);
    mocks.reportAgentPassPhaseAsUser.mockResolvedValue(null);
    // the workflow runs the unit once, then stops the pass as stuck on it
    mocks.getAgentPassAsUser.mockImplementation(async () =>
      mocks.reportAgentPassStateAsUser.mock.calls.length <= 1
        ? {
            id: "pass_1",
            status: "running",
            instruction: { seq: 1, kind: "run", phase: "marking", attempt: 1, unit },
            expects: "phaseReport",
            errorMessage: null,
          }
        : {
            id: "pass_1",
            status: "stuck",
            instruction: { seq: 2, kind: "stuck", phase: "marking", missing: ["Grelha"], unit },
            expects: null,
            errorMessage: null,
          },
    );

    await useStore.getState().runAgentPass();

    // the editor told the workflow which unit is next and how far each one is
    expect(mocks.reportAgentPassStateAsUser.mock.calls[0]).toEqual([
      "pass_1",
      expect.objectContaining({
        kind: "phase",
        phase: "marking",
        marking: {
          unit,
          remaining: 2,
          units: [
            { ...unit, entries: 1, covered: 0 },
            { id: "d:infra ac", label: "Infra AC", entries: 1, covered: 0 },
          ],
        },
      }),
    ]);
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledTimes(1);
    expect(mocks.startAgentRunAsUser).toHaveBeenCalledWith(
      expect.objectContaining({ passId: "pass_1", passPhase: "marking", passUnit: "Exaustão" }),
    );
    expect(mocks.reportAgentPassPhaseAsUser).toHaveBeenCalledWith(
      "pass_1",
      1,
      expect.objectContaining({ status: "completed" }),
    );
    expect(useStore.getState().agentTranscript.messages.at(-1)?.notice?.text).toContain(
      "A marcação de Exaustão não terminou",
    );
  });

  it("starts no built-in run when the approved plan is an external agent's", async () => {
    withPlanAwaiting("external");
    useStore.getState().approveAgentPlan();
    expect(useStore.getState().project.aiWorkflow?.checkpoint?.status).toBe("approved");
    // the external agent marks from here: a built-in run beside it would mark the same drawing
    await Promise.resolve();
    expect(useStore.getState().agentRunning).toBe(false);
    expect(mocks.startAgentRunAsUser).not.toHaveBeenCalled();
    expect(mocks.runTakeoffAgentTurn).not.toHaveBeenCalled();
  });
});
