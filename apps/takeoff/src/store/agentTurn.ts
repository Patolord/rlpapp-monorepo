/**
 * One turn of the built-in agent, what `sendAgentMessage` of the chat slice (agentChat.ts) runs:
 * the run opened on the company's ledger, the conversation compacted first when its context is
 * high, the model's turn streamed into the transcript (with checkpoints on disk as it goes) and
 * the run closed with how it ended. A phase of a pass and a task outside the pass
 * (lib/agent/task.ts) are the same turn with their own prompt and tools and a fresh context.
 */
import {
  finishAgentRunAsUser,
  reportAgentReviewStatsAsUser,
  startAgentRunAsUser,
} from "../lib/account/convex";
import { appContext, saveAgentViews } from "../lib/agent/appContext";
import {
  estimateTranscriptContext,
  splitMessagesForChatCompaction,
  summarizeChatMessages,
} from "../lib/agent/llm/compaction";
import { createProxyAnthropicModel, runTakeoffAgentTurn } from "../lib/agent/llm/run";
import {
  type AgentTranscript,
  emptyTranscript,
  saveAgentTranscript,
  type TranscriptMessage,
  type TranscriptNotice,
  type TranscriptToolItem,
} from "../lib/agent/llm/transcript";
import { passRunLabel } from "../lib/agent/pass/phases";
import type { PhaseRun, PhaseTurn } from "../lib/agent/pass/runner";
import type { AgentTaskRun } from "../lib/agent/task";
import { aiStats } from "../lib/aiReview";
import { bindAgentContextToProject } from "./agentProjectBinding";
import {
  agentRun,
  friendlyAgentError,
  nextId,
  TURN_NOT_RUN,
  transcriptKeyOf,
} from "./agentRunState";
import type { State } from "./index";
import type { SetState } from "./shared";

const STREAM_CHECKPOINT_DEBOUNCE_MS = 400;

/** Resolves with how the turn ended; `TURN_NOT_RUN` when it never began. */
export async function sendAgentMessage(
  set: SetState,
  get: () => State,
  rawPrompt: string,
  run?: PhaseRun | AgentTaskRun,
): Promise<PhaseTurn> {
  const prompt = rawPrompt.trim();
  if (!prompt || get().agentRunning || get().agentCompacting) return TURN_NOT_RUN;
  const phaseRun = run && "phase" in run ? run : undefined;
  const taskRun = run && "task" in run ? run : undefined;

  const { account, project, projectSession: originSession } = get();
  if (account.status !== "signedIn") {
    set({ agentError: "Entre com a sua conta da empresa para usar o agente de IA." });
    return TURN_NOT_RUN;
  }
  if (account.offline) {
    set({ agentError: "Sem conexão com a internet para conversar com o agente de IA." });
    return TURN_NOT_RUN;
  }

  const originProjectId = project.id;
  const originProjectName = project.name;
  const projectKey = transcriptKeyOf(originProjectId);
  const isStillOriginProject = () =>
    get().projectSession === originSession && get().project.id === originProjectId;

  // Acquire the run lock and install the abort controller BEFORE any async work
  // so concurrent sends are rejected and Stop cancels during startup too.
  const abortController = new AbortController();
  agentRun.activeAbortController = abortController;
  set({ agentRunning: true, agentLiveContextTokens: null, agentError: null });

  const releaseLock = () => {
    if (agentRun.activeAbortController === abortController) {
      agentRun.activeAbortController = null;
    }
    set({
      agentRunning: false,
      agentCompacting: false,
      agentLiveContextTokens: null,
      agentCurrentRunId: null,
    });
  };

  try {
    // Ensure transcript belongs to current takeoff before appending.
    if (get().agentTranscript.projectId !== projectKey) {
      await get().loadAgentTranscriptForProject(projectKey);
    }
  } catch (e) {
    releaseLock();
    set({ agentError: friendlyAgentError(e) });
    return TURN_NOT_RUN;
  }

  if (abortController.signal.aborted || !isStillOriginProject()) {
    releaseLock();
    return TURN_NOT_RUN;
  }

  let runMeta: Awaited<ReturnType<typeof startAgentRunAsUser>>;
  try {
    runMeta = await startAgentRunAsUser({
      takeoffName: originProjectName,
      takeoffExternalId: originProjectId,
      ...(phaseRun?.passId
        ? {
            passId: phaseRun.passId,
            passPhase: phaseRun.phase.id,
            passUnit: phaseRun.unit?.label,
          }
        : {}),
      // the ledger files a task under what it is for, apart from the cost of a takeoff
      ...(taskRun ? { purpose: taskRun.task.id } : {}),
    });
  } catch (e) {
    if (await get().handleSignedOut(e)) {
      releaseLock();
      set({ agentStatus: null });
      return TURN_NOT_RUN;
    }
    releaseLock();
    set({ agentError: friendlyAgentError(e) });
    void get().refreshAgentStatus();
    return TURN_NOT_RUN;
  }

  if (abortController.signal.aborted || !isStillOriginProject()) {
    releaseLock();
    void finishAgentRunAsUser({
      runId: runMeta.runId,
      status: "aborted",
    })
      .catch(() => undefined)
      .finally(() => {
        void get().refreshAgentStatus();
      });
    return TURN_NOT_RUN;
  }

  // Auto-compact older history before starting the turn when context is high.
  let baseTranscript =
    get().agentTranscript.projectId === projectKey
      ? get().agentTranscript
      : emptyTranscript(projectKey);
  const preSendContext = estimateTranscriptContext(baseTranscript, runMeta.model, {
    instructionsExtra: runMeta.instructionsExtra,
  });
  // a phase of a pass starts with a fresh context: there is no history to compact for it
  if (!run && preSendContext.shouldAutoCompactBeforeSend) {
    const { toCompact, toKeep } = splitMessagesForChatCompaction(baseTranscript.messages);
    if (toCompact.length > 0) {
      set({ agentCompacting: true, agentCurrentRunId: runMeta.runId });
      try {
        const summaryModel = createProxyAnthropicModel(runMeta.model, runMeta.runId);
        const compacted = await summarizeChatMessages({
          model: summaryModel,
          existingSummary: baseTranscript.summary,
          messagesToCompact: toCompact,
          abortSignal: abortController.signal,
        });
        baseTranscript = {
          ...baseTranscript,
          summary: compacted.summary,
          compactedCount: (baseTranscript.compactedCount ?? 0) + toCompact.length,
          compactedAt: Date.now(),
          lastContextTokens: undefined,
          messages: toKeep,
          updatedAt: Date.now(),
        };
        if (isStillOriginProject()) {
          agentRun.transcriptRev += 1;
          set({ agentTranscript: baseTranscript });
        }
        void saveAgentTranscript(baseTranscript);
      } catch (err) {
        if (abortController.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          releaseLock();
          void finishAgentRunAsUser({ runId: runMeta.runId, status: "aborted" })
            .catch(() => undefined)
            .finally(() => {
              void get().refreshAgentStatus();
            });
          return TURN_NOT_RUN;
        }
      } finally {
        set({ agentCompacting: false });
      }
    }
  }

  if (abortController.signal.aborted || !isStillOriginProject()) {
    releaseLock();
    void finishAgentRunAsUser({ runId: runMeta.runId, status: "aborted" })
      .catch(() => undefined)
      .finally(() => {
        void get().refreshAgentStatus();
      });
    return TURN_NOT_RUN;
  }

  const historyBefore = baseTranscript.messages;
  const summaryBefore = baseTranscript.summary;
  const userMessage: TranscriptMessage = {
    id: nextId("u"),
    role: "user",
    text: prompt,
    ...(phaseRun
      ? {
          phase: {
            id: phaseRun.phase.id,
            // a run of the marking is one unit's: the marker in the chat names it
            label: passRunLabel(phaseRun.phase.id, phaseRun.unit?.label),
            attempt: phaseRun.attempt,
          },
        }
      : taskRun
        ? { phase: { id: taskRun.task.id, label: taskRun.task.label, attempt: 1 } }
        : {}),
    createdAt: Date.now(),
  };
  const assistantId = nextId("a");
  const assistantMessage: TranscriptMessage = {
    id: assistantId,
    role: "assistant",
    text: "",
    tools: [],
    createdAt: Date.now(),
  };

  let runTranscript: AgentTranscript = {
    ...baseTranscript,
    projectId: projectKey,
    // the review of the suggestions keeps reporting to the run that drew them, not to a task
    ...(taskRun ? {} : { lastRunId: runMeta.runId }),
    messages: [...historyBefore, userMessage, assistantMessage],
    updatedAt: Date.now(),
  };

  const syncStoreTranscript = (next: AgentTranscript) => {
    runTranscript = next;
    if (isStillOriginProject()) {
      agentRun.transcriptRev += 1;
      set({ agentTranscript: next });
    }
  };

  let checkpointTimer: ReturnType<typeof setTimeout> | null = null;
  const persistCheckpoint = (immediate: boolean) => {
    if (immediate) {
      if (checkpointTimer !== null) {
        clearTimeout(checkpointTimer);
        checkpointTimer = null;
      }
      void saveAgentTranscript(runTranscript);
      return;
    }
    if (checkpointTimer !== null) return;
    checkpointTimer = setTimeout(() => {
      checkpointTimer = null;
      void saveAgentTranscript(runTranscript);
    }, STREAM_CHECKPOINT_DEBOUNCE_MS);
  };

  const updateAssistantMessage = (
    updater: (msg: TranscriptMessage) => TranscriptMessage,
    checkpointMode: "immediate" | "debounced" | "none",
  ) => {
    const next: AgentTranscript = {
      ...runTranscript,
      messages: runTranscript.messages.map((m) => (m.id === assistantId ? updater(m) : m)),
      updatedAt: Date.now(),
    };
    syncStoreTranscript(next);
    if (checkpointMode === "immediate") persistCheckpoint(true);
    else if (checkpointMode === "debounced") persistCheckpoint(false);
  };

  agentRun.transcriptRev += 1;
  set({
    agentCurrentRunId: runMeta.runId,
    agentTranscript: runTranscript,
  });
  persistCheckpoint(true);

  const projectCtx = bindAgentContextToProject(appContext, isStillOriginProject);
  const boundCtx = taskRun?.context?.(projectCtx) ?? projectCtx;

  let finalStatus: "completed" | "aborted" | "error" = "completed";
  let errorMessage: string | undefined;
  let runNotice: TranscriptNotice | undefined;
  let latestContextTokens: number | undefined;
  const toolsDone: string[] = [];

  try {
    const result = await runTakeoffAgentTurn({
      // a phase reads the takeoff, the inventory and the handoff notes, not the chat
      history: run ? [] : historyBefore,
      summary: run ? undefined : summaryBefore,
      phase: phaseRun?.phase,
      task: taskRun?.task,
      prompt,
      ctx: boundCtx,
      modelId: runMeta.model,
      maxTurns: taskRun
        ? Math.min(runMeta.maxTurnsPerRun, taskRun.task.maxTurns)
        : runMeta.maxTurnsPerRun,
      maxTokensPerTurn: runMeta.maxTokensPerTurn,
      instructionsExtra: runMeta.instructionsExtra,
      runId: runMeta.runId,
      abortSignal: abortController.signal,
      onTextDelta: (delta) => {
        updateAssistantMessage(
          (m) => ({
            ...m,
            text: m.text + delta,
          }),
          "debounced",
        );
      },
      onToolStart: ({ toolName, label }) => {
        const item: TranscriptToolItem = {
          id: nextId("t"),
          toolName,
          label,
          status: "running",
        };
        updateAssistantMessage(
          (m) => ({
            ...m,
            tools: [...(m.tools ?? []), item],
          }),
          "immediate",
        );
      },
      onToolFinish: ({ toolName, isError, summary }) => {
        if (!isError) toolsDone.push(toolName);
        updateAssistantMessage((m) => {
          const tools = [...(m.tools ?? [])];
          // Complete the latest running entry for this toolName.
          for (let i = tools.length - 1; i >= 0; i--) {
            if (tools[i].toolName === toolName && tools[i].status === "running") {
              tools[i] = {
                ...tools[i],
                status: isError ? "error" : "done",
                summary,
              };
              break;
            }
          }
          return { ...m, tools };
        }, "immediate");
      },
      onStepFinish: ({ promptTokens }) => {
        if (promptTokens > 0) {
          latestContextTokens = promptTokens;
          if (isStillOriginProject()) {
            set({ agentLiveContextTokens: promptTokens });
          }
        }
      },
      onContextCompacted: ({ summarizedCount, afterTokens }) => {
        if (afterTokens > 0) {
          latestContextTokens = afterTokens;
          if (isStillOriginProject()) {
            set({ agentLiveContextTokens: afterTokens });
          }
        }
        const item: TranscriptToolItem = {
          id: nextId("t"),
          toolName: "compact_context",
          label: "Compactando contexto…",
          status: "done",
          summary: `Contexto compactado (${summarizedCount} turnos anteriores resumidos)`,
        };
        updateAssistantMessage(
          (m) => ({
            ...m,
            tools: [...(m.tools ?? []), item],
          }),
          "immediate",
        );
      },
    });

    if (result.lastPromptTokens && result.lastPromptTokens > 0) {
      latestContextTokens = result.lastPromptTokens;
    }

    if (result.aborted) {
      finalStatus = "aborted";
    } else if (result.hitTurnLimit) {
      runNotice = {
        kind: "warning",
        text: `Limite de ${runMeta.maxTurnsPerRun} turnos atingido antes de concluir a resposta. Clique em Continuar para prosseguir ou abra um novo chat.`,
        canContinue: true,
      };
    } else if (result.hitTokenLimit) {
      runNotice = {
        kind: "warning",
        text: `O turno atingiu o teto de ${runMeta.maxTokensPerTurn.toLocaleString("pt-BR")} tokens de saída. Clique em Continuar ou peça para dividir por sistema.`,
        canContinue: true,
      };
    } else if (!result.text.trim()) {
      runNotice = {
        kind: "info",
        text: "A execução terminou sem texto final. Revise as sugestões aplicadas na planta ou clique em Continuar.",
        canContinue: true,
      };
    }
  } catch (e) {
    if (abortController.signal.aborted || !isStillOriginProject()) {
      finalStatus = "aborted";
    } else {
      finalStatus = "error";
      errorMessage = friendlyAgentError(e);
      if (isStillOriginProject()) {
        set({ agentError: errorMessage });
      }
    }
  } finally {
    if (checkpointTimer !== null) {
      clearTimeout(checkpointTimer);
      checkpointTimer = null;
    }
    // Close out any dangling running tool badges on abort/error and attach any run notice.
    updateAssistantMessage((m) => {
      const tools = m.tools?.map((t) =>
        t.status === "running"
          ? {
              ...t,
              status: (finalStatus === "error" ? "error" : "done") as "done" | "error",
              summary:
                t.summary ?? (finalStatus === "aborted" ? "Interrompido pelo usuário" : undefined),
            }
          : t,
      );
      return {
        ...m,
        ...(tools && tools.length > 0 ? { tools } : {}),
        // a phase that ran out of turns is run again by the pass: no "Continuar" to click
        ...(runNotice && !run ? { notice: runNotice } : {}),
      };
    }, "none");

    if (latestContextTokens && latestContextTokens > 0) {
      syncStoreTranscript({
        ...runTranscript,
        lastContextTokens: latestContextTokens,
        updatedAt: Date.now(),
      });
    }

    releaseLock();
    void saveAgentTranscript(runTranscript);
    // what the agent saw this turn goes into the takeoff before anything saves it
    saveAgentViews();

    const stats = isStillOriginProject() ? aiStats(get().project) : null;
    // a plan waiting for approval comes first: its locations are suggestions too, and the
    // review of markings would open over the plan the user is asked to read
    const planAwaits =
      isStillOriginProject() && get().project.aiWorkflow?.checkpoint?.status === "requested";
    // nor between the phases of a pass: it opens once, when the pass stops (runAgentPass)
    if (finalStatus === "completed" && stats !== null && stats.pending > 0 && !planAwaits && !run) {
      get().setAiReviewOpen(true);
    }
    const hasAnyAi =
      stats !== null && stats.pending + stats.accepted + stats.edited + stats.rejected > 0;
    void Promise.all([
      finishAgentRunAsUser({
        runId: runMeta.runId,
        status: finalStatus,
        errorMessage,
      }),
      hasAnyAi && stats && !taskRun
        ? reportAgentReviewStatsAsUser({ runId: runMeta.runId, reviewStats: stats })
        : Promise.resolve(null),
    ])
      .catch(() => undefined)
      .finally(() => {
        void get().refreshAgentStatus();
      });
  }
  return { status: finalStatus, unfinished: runNotice !== undefined, tools: toolsDone };
}
