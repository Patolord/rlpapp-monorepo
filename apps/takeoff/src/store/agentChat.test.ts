import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentTranscript } from "../lib/agent/llm/transcript";
import { emptyProject } from "../lib/types";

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

describe("agentChat store: the transcript of the open takeoff and its compaction", () => {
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
});
