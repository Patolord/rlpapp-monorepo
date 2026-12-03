import {
  type AgentStatus,
  fetchAgentStatusAsUser,
  finishAgentRunAsUser,
  refusalMessage,
  reportAgentReviewStatsAsUser,
  startAgentRunAsUser,
} from "../lib/account/convex";
import { appContext, saveAgentViews } from "../lib/agent/appContext";
import type { AgentContext } from "../lib/agent/context";
import {
  estimateTranscriptContext,
  splitMessagesForChatCompaction,
  summarizeChatMessages,
} from "../lib/agent/llm/compaction";
import { createProxyAnthropicModel, runTakeoffAgentTurn } from "../lib/agent/llm/run";
import {
  type AgentTranscript,
  emptyTranscript,
  loadAgentTranscript,
  saveAgentTranscript,
  type TranscriptMessage,
  type TranscriptNotice,
  type TranscriptToolItem,
} from "../lib/agent/llm/transcript";
import {
  notePassDrivenHere,
  PASS_HELD_ELSEWHERE,
  passHeldElsewhere,
} from "../lib/agent/pass/elsewhere";
import { passRunLabel } from "../lib/agent/pass/phases";
import {
  localPassDriver,
  type PhaseRun,
  type PhaseTurn,
  runPass,
  stuckSummary,
} from "../lib/agent/pass/runner";
import { serverPassApi } from "../lib/agent/pass/serverApi";
import { openServerPass, PassAbortedError } from "../lib/agent/pass/serverDriver";
import { planSnapshot } from "../lib/agent/planOverview";
import type { AgentTaskRun } from "../lib/agent/task";
import { ToolError } from "../lib/agent/toolTypes";
import {
  approvePlan,
  endPass,
  passStep,
  startPass,
  type WorkflowPhase,
} from "../lib/agent/workflow";
import { aiStats } from "../lib/aiReview";
import { isWebMode } from "../lib/webHost";
import { getActiveWebWorkspace, saveWebWorkspace } from "../lib/webWorkspace";
import { sendAgentPlanBack } from "./agentPlanRevision";
import { agentWantsServerReading, runAgentServerReading } from "./agentServerReading";
import type { Slice } from "./shared";

export interface AgentChatSlice {
  agentPanelOpen: boolean;
  agentStatus: AgentStatus | null;
  agentStatusLoading: boolean;
  agentStatusError: string | null;
  agentTranscript: AgentTranscript;
  agentRunning: boolean;
  agentCompacting: boolean;
  agentLiveContextTokens: number | null;
  agentCurrentRunId: string | null;
  agentError: string | null;
  /** The app is driving a pass (lib/agent/pass): one phase after another until it stops. */
  agentPassActive: boolean;
  /** The phase the pass is running now; null between passes. */
  agentPassPhase: WorkflowPhase | null;

  setAgentPanelOpen(open: boolean): void;
  refreshAgentStatus(): Promise<void>;
  loadAgentTranscriptForProject(projectId: string): Promise<void>;
  /**
   * One turn of the agent. A chat message runs with the whole method, every tool and the
   * conversation so far; with `run`, it is one phase of a pass, or a task of its own outside
   * the pass (lib/agent/task.ts): that phase's or task's prompt and tools, and a fresh context.
   * Resolves with how the turn ended.
   */
  sendAgentMessage(prompt: string, run?: PhaseRun | AgentTaskRun): Promise<PhaseTurn>;
  /**
   * Start or go on with the pass over this takeoff, driven by the app: each phase in its own
   * turn, until the plan needs approval, a phase does not get done, or the pass is finished.
   */
  runAgentPass(): Promise<void>;
  compactAgentConversation(): Promise<boolean>;
  stopAgentRun(): void;
  clearAgentConversation(): Promise<void>;
  syncAgentReviewStats(): void;
  /** Approve the plan the agent put to the user and, when it can run, let it go on. */
  approveAgentPlan(): void;
  /**
   * Send the plan back with what to change instead of approving it: the planning phase of the
   * same pass runs again with the user's words (see store/agentPlanRevision.ts).
   */
  requestAgentPlanRevision(feedback: string): Promise<boolean>;
  /** Close the pass under way: its phases and inventory leave the takeoff, the markings stay. */
  endAgentPass(): void;
}

const STREAM_CHECKPOINT_DEBOUNCE_MS = 400;

/** A turn that never ran: refused, signed out, or the takeoff was replaced first. */
const TURN_NOT_RUN: PhaseTurn = { status: "skipped", tools: [] };

let activeAbortController: AbortController | null = null;
/** The pass under way, for Stop to end it between two phases too, not only during a turn. */
let activePassAbort: AbortController | null = null;
let msgSeq = 0;
let transcriptRev = 0;
const nextId = (prefix: string) => `${prefix}_${Date.now()}_${++msgSeq}`;

export function transcriptKeyOf(projectId: string | undefined): string {
  return projectId?.trim() || "unsaved";
}

function friendlyAgentError(err: unknown): string {
  const msg = refusalMessage(err);
  if (/Limite mensal da empresa/i.test(msg)) return msg;
  if (/Seu limite mensal/i.test(msg)) return msg;
  if (/desativado pela empresa/i.test(msg)) return msg;
  if (/401|UNAUTHENTICATED|Sessão inválida/i.test(msg)) {
    return "Sua sessão expirou. Clique em Entrar no topo e tente novamente.";
  }
  if (/403|FORBIDDEN|Permissão/i.test(msg)) {
    return "Sua conta não tem permissão para usar o agente de IA.";
  }
  if (/429/i.test(msg)) {
    return "Muitas chamadas simultâneas ou limite atingido. Aguarde um instante e tente novamente.";
  }
  return msg || "Ocorreu um erro ao conversar com o agente de IA.";
}

/**
 * Wraps an `AgentContext` so every read, PDF render, and project mutation fails
 * with `ToolError` if the user switches or replaces the open takeoff mid-run.
 */
export function bindAgentContextToProject(
  base: AgentContext,
  isStillOriginProject: () => boolean,
): AgentContext {
  const assertOrigin = () => {
    if (!isStillOriginProject()) {
      throw new ToolError(
        "O takeoff foi trocado durante a execução do agente; a operação foi cancelada para evitar alterar outro projeto.",
      );
    }
  };
  return {
    seen: base.seen,
    project: () => {
      assertOrigin();
      return base.project();
    },
    commit: (mutate) => {
      assertOrigin();
      base.commit((p) => {
        assertOrigin();
        return mutate(p);
      });
    },
    catalog: () => {
      assertOrigin();
      return base.catalog();
    },
    async doc(drawing) {
      assertOrigin();
      const d = await base.doc(drawing);
      assertOrigin();
      return {
        sizes: d.sizes,
        text: async (page) => {
          assertOrigin();
          const res = await d.text(page);
          assertOrigin();
          return res;
        },
        view: async (page, region, opts) => {
          assertOrigin();
          const res = await d.view(page, region, opts);
          assertOrigin();
          return res;
        },
        detectRoom: async (page, seed, opts) => {
          assertOrigin();
          const res = await d.detectRoom(page, seed, opts);
          assertOrigin();
          return res;
        },
        findSimilar: async (page, box, minScore) => {
          assertOrigin();
          const res = await d.findSimilar(page, box, minScore);
          assertOrigin();
          return res;
        },
      };
    },
    activePage: () => {
      assertOrigin();
      return base.activePage();
    },
    memory: () => {
      assertOrigin();
      return base.memory();
    },
    proposeMemory: (input) => {
      assertOrigin();
      return base.proposeMemory(input);
    },
    notify: (message) => {
      if (isStillOriginProject()) base.notify?.(message);
    },
    autoApprovePlan: () => base.autoApprovePlan(),
    // only the built-in agent's run is bound to a project this way
    origin: "builtin",
  };
}

export const createAgentChatSlice: Slice<AgentChatSlice> = (set, get) => {
  return {
    agentPanelOpen: false,
    agentStatus: null,
    agentStatusLoading: false,
    agentStatusError: null,
    agentTranscript: emptyTranscript("default"),
    agentRunning: false,
    agentCompacting: false,
    agentLiveContextTokens: null,
    agentCurrentRunId: null,
    agentError: null,
    agentPassActive: false,
    agentPassPhase: null,

    setAgentPanelOpen: (agentPanelOpen) => {
      set({ agentPanelOpen });
      if (agentPanelOpen) {
        const { account, project, agentTranscript } = get();
        const key = transcriptKeyOf(project.id);
        if (agentTranscript.projectId !== key) {
          void get().loadAgentTranscriptForProject(key);
        }
        if (account.status === "signedIn" && !account.offline) {
          void get().refreshAgentStatus();
        }
      }
    },

    refreshAgentStatus: async () => {
      const { account } = get();
      if (account.status !== "signedIn" || account.offline) {
        set({ agentStatus: null, agentStatusLoading: false, agentStatusError: null });
        return;
      }
      set({ agentStatusLoading: true, agentStatusError: null });
      try {
        const agentStatus = await fetchAgentStatusAsUser();
        set({ agentStatus, agentStatusLoading: false, agentStatusError: null });
      } catch (e) {
        if (await get().handleSignedOut(e)) {
          set({ agentStatus: null, agentStatusLoading: false, agentStatusError: null });
          return;
        }
        set({ agentStatusLoading: false, agentStatusError: refusalMessage(e) });
      }
    },

    loadAgentTranscriptForProject: async (projectId) => {
      const key = transcriptKeyOf(projectId);
      const revAtStart = transcriptRev;
      const sessionAtStart = get().projectSession;
      const loaded = await loadAgentTranscript(key);
      // Apply only when neither the project nor the transcript changed while reading disk.
      if (
        transcriptRev === revAtStart &&
        get().projectSession === sessionAtStart &&
        transcriptKeyOf(get().project.id) === key
      ) {
        transcriptRev += 1;
        set({ agentTranscript: loaded, agentError: null });
      }
    },

    sendAgentMessage: async (rawPrompt, run) => {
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
      activeAbortController = abortController;
      set({ agentRunning: true, agentLiveContextTokens: null, agentError: null });

      const releaseLock = () => {
        if (activeAbortController === abortController) {
          activeAbortController = null;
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
              transcriptRev += 1;
              set({ agentTranscript: baseTranscript });
            }
            void saveAgentTranscript(baseTranscript);
          } catch (err) {
            if (
              abortController.signal.aborted ||
              (err instanceof Error && err.name === "AbortError")
            ) {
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
          transcriptRev += 1;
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

      transcriptRev += 1;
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
                    t.summary ??
                    (finalStatus === "aborted" ? "Interrompido pelo usuário" : undefined),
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
        if (
          finalStatus === "completed" &&
          stats !== null &&
          stats.pending > 0 &&
          !planAwaits &&
          !run
        ) {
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
    },

    runAgentPass: async () => {
      if (get().agentPassActive || get().agentRunning || get().agentCompacting) return;
      const { account, project, projectSession: originSession } = get();
      if (account.status !== "signedIn") {
        set({ agentError: "Entre com a sua conta da empresa para usar o agente de IA." });
        return;
      }
      if (account.offline) {
        set({ agentError: "Sem conexão com a internet para conversar com o agente de IA." });
        return;
      }
      const originProjectId = project.id;
      const sameProject = () =>
        get().projectSession === originSession && get().project.id === originProjectId;

      const passAbort = new AbortController();
      activePassAbort = passAbort;
      set({ agentPassActive: true, agentError: null });
      let serverPassId: string | undefined;
      try {
        // a pass another tab or session is driving now is not taken from it (pass/elsewhere.ts)
        if (isWebMode() && (await passHeldElsewhere(serverPassApi, originProjectId))) {
          if (sameProject()) set({ agentError: PASS_HELD_ELSEWHERE });
          return;
        }
        // started here, not by the model: the plan gate holds from the first tool call
        get().commit(startPass);
        // with the company's setting on, a pass that starts hands its reading to the server
        const serverReading = agentWantsServerReading(get);
        // On the web the backend's workflow owns the pass: it decides each step, counts the
        // runs and waits for the approval, and the pass survives a reloaded page. Elsewhere
        // (the desktop app, with no backend pass) the same rule runs here.
        const driver = isWebMode()
          ? await openServerPass(serverPassApi, {
              takeoffExternalId: originProjectId,
              takeoffName: project.name,
              workspaceId: getActiveWebWorkspace()?.id,
              state: passStep(get().project),
              // a pass that waits for the approval is approved only when the takeoff shows
              // the user approved the plan, never because the plan stopped waiting
              planApproved: get().project.aiWorkflow?.checkpoint?.status === "approved",
              approvedPlan: planSnapshot(get().project),
              // and goes back to planning only when the user sent the plan back
              planRevision: get().project.aiWorkflow?.planRevision?.feedback,
              signal: passAbort.signal,
              serverReading,
            })
          : localPassDriver();
        serverPassId = driver.passId;
        if (serverPassId) notePassDrivenHere(serverPassId);
        if (serverPassId && serverReading) {
          await runAgentServerReading(get, serverPassId, passAbort.signal, sameProject);
        }
        const outcome = await runPass({
          driver,
          project: () => get().project,
          runPhase: async (phaseRun) => {
            // another takeoff was opened between two phases: the pass ends with the one it began on
            if (!sameProject() || passAbort.signal.aborted) return TURN_NOT_RUN;
            set({ agentPassPhase: phaseRun.phase.id });
            const turn = await get().sendAgentMessage(phaseRun.kickoff, phaseRun);
            // On the web the takeoff is what a reloaded page comes back to: saved here, a
            // reload right after a phase does not lose its handoff, plan or markings.
            if (isWebMode() && sameProject() && getActiveWebWorkspace() && get().dirty) {
              await saveWebWorkspace({ silent: true }).catch(() => false);
            }
            return turn;
          },
        });
        if (!sameProject()) return;
        if (outcome.status === "stuck") {
          const notice: TranscriptNotice = {
            kind: "warning",
            text: stuckSummary(outcome).slice(0, 480),
            canContinue: true,
          };
          const transcript = get().agentTranscript;
          const last = [...transcript.messages].reverse().find((m) => m.role === "assistant");
          if (last) {
            const next: AgentTranscript = {
              ...transcript,
              messages: transcript.messages.map((m) => (m.id === last.id ? { ...m, notice } : m)),
              updatedAt: Date.now(),
            };
            transcriptRev += 1;
            set({ agentTranscript: next });
            void saveAgentTranscript(next);
          }
        }
        if (outcome.status === "done") {
          get().setStatus("Passada do agente concluída: revise as sugestões");
        }
        if (outcome.status === "done" || outcome.status === "stuck") {
          if (aiStats(get().project).pending > 0) get().setAiReviewOpen(true);
        }
      } catch (e) {
        // the user stopped the pass while it waited for the backend: nothing to report
        if (e instanceof PassAbortedError || passAbort.signal.aborted) {
          if (serverPassId) void serverPassApi.cancel(serverPassId).catch(() => undefined);
          return;
        }
        // the backend refused or did not answer: what is on the takeoff stays, and the user
        // goes on with Continuar passada
        if (await get().handleSignedOut(e)) {
          set({ agentStatus: null });
        } else if (sameProject()) {
          set({ agentError: friendlyAgentError(e) });
        }
      } finally {
        if (activePassAbort === passAbort) activePassAbort = null;
        set({ agentPassActive: false, agentPassPhase: null });
      }
    },

    compactAgentConversation: async () => {
      if (get().agentRunning || get().agentCompacting) return false;
      const { account, project, projectSession: originSession, agentTranscript } = get();
      if (account.status !== "signedIn" || account.offline) return false;

      const projectKey = transcriptKeyOf(project.id);
      if (agentTranscript.projectId !== projectKey) return false;
      const { toCompact, toKeep } = splitMessagesForChatCompaction(agentTranscript.messages);
      if (toCompact.length === 0) return false;

      const originProjectId = project.id;
      const isStillOriginProject = () =>
        get().projectSession === originSession && get().project.id === originProjectId;

      const abortController = new AbortController();
      activeAbortController = abortController;
      set({ agentCompacting: true, agentError: null });

      let runId: string | null = null;
      let status: "completed" | "aborted" | "error" = "completed";
      let errMsg: string | undefined;

      try {
        const runMeta = await startAgentRunAsUser({
          takeoffName: project.name,
          takeoffExternalId: originProjectId,
        });
        runId = runMeta.runId;
        set({ agentCurrentRunId: runId });

        const model = createProxyAnthropicModel(runMeta.model, runMeta.runId);
        const res = await summarizeChatMessages({
          model,
          existingSummary: agentTranscript.summary,
          messagesToCompact: toCompact,
          abortSignal: abortController.signal,
        });

        if (!isStillOriginProject() || abortController.signal.aborted) {
          status = "aborted";
          return false;
        }

        const nextTranscript: AgentTranscript = {
          ...agentTranscript,
          lastRunId: runMeta.runId,
          summary: res.summary,
          compactedCount: (agentTranscript.compactedCount ?? 0) + toCompact.length,
          compactedAt: Date.now(),
          lastContextTokens: undefined,
          messages: toKeep,
          updatedAt: Date.now(),
        };
        transcriptRev += 1;
        set({ agentTranscript: nextTranscript, agentLiveContextTokens: null });
        await saveAgentTranscript(nextTranscript);
        return true;
      } catch (e) {
        if (abortController.signal.aborted || !isStillOriginProject()) {
          status = "aborted";
        } else {
          status = "error";
          errMsg = friendlyAgentError(e);
          if (isStillOriginProject()) set({ agentError: errMsg });
        }
        return false;
      } finally {
        if (activeAbortController === abortController) {
          activeAbortController = null;
        }
        set({ agentCompacting: false, agentCurrentRunId: null });
        if (runId) {
          void finishAgentRunAsUser({
            runId,
            status,
            errorMessage: errMsg,
          })
            .catch(() => undefined)
            .finally(() => {
              void get().refreshAgentStatus();
            });
        }
      }
    },

    stopAgentRun: () => {
      // the pass first: a turn that ends as interrupted is then not followed by another phase
      activePassAbort?.abort();
      activeAbortController?.abort();
    },

    clearAgentConversation: async () => {
      if (get().agentRunning || get().agentCompacting) return;
      transcriptRev += 1;
      const fresh = emptyTranscript(transcriptKeyOf(get().project.id));
      set({ agentTranscript: fresh, agentLiveContextTokens: null, agentError: null });
      await saveAgentTranscript(fresh);
    },

    syncAgentReviewStats: () => {
      const { account, agentTranscript, project } = get();
      if (account.status !== "signedIn" || account.offline) return;
      if (!agentTranscript.lastRunId) return;
      if (agentTranscript.projectId !== transcriptKeyOf(project.id)) return;
      void reportAgentReviewStatsAsUser({
        runId: agentTranscript.lastRunId,
        reviewStats: aiStats(project),
      }).catch(() => undefined);
    },

    approveAgentPlan: () => {
      const checkpoint = get().project.aiWorkflow?.checkpoint;
      if (checkpoint?.status !== "requested") return;
      get().commit((p) => approvePlan(p, Date.now()));
      get().setStatus("Plano aprovado: o agente já pode marcar as quantidades");
      // The built-in agent goes on by itself, but only with a plan of its own: an external
      // agent (MCP) reads the approval in get_workflow and marks, and starting a built-in run
      // beside it would have two agents marking the same drawing.
      if (checkpoint.requestedBy !== "builtin") return;
      // the pass goes on from the takeoff, not from the chat: the marking phase starts fresh
      void get().runAgentPass();
    },

    requestAgentPlanRevision: (feedback) => sendAgentPlanBack(get, feedback),

    endAgentPass: () => {
      // not under a run: the agent would go on marking with the gate gone
      const { agentRunning, agentCompacting, agentPassActive } = get();
      if (agentRunning || agentCompacting || agentPassActive || !get().project.aiWorkflow) return;
      const takeoffId = get().project.id;
      get().commit(endPass);
      get().setStatus("Passada do agente encerrada: as marcações continuam na planta");
      // the backend's pass ends with it; the takeoff is what counts, so a failure here is silent
      if (isWebMode() && takeoffId) {
        void serverPassApi
          .active(takeoffId)
          .then((pass) => (pass ? serverPassApi.cancel(pass.id) : null))
          .catch(() => undefined);
      }
    },
  };
};
