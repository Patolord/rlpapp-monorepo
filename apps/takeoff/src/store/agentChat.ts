import {
  type AgentStatus,
  fetchAgentStatusAsUser,
  finishAgentRunAsUser,
  refusalMessage,
  reportAgentReviewStatsAsUser,
  startAgentRunAsUser,
} from "../lib/account/convex";
import { appContext } from "../lib/agent/appContext";
import type { AgentContext } from "../lib/agent/context";
import { runTakeoffAgentTurn } from "../lib/agent/llm/run";
import {
  type AgentTranscript,
  emptyTranscript,
  loadAgentTranscript,
  saveAgentTranscript,
  type TranscriptMessage,
  type TranscriptToolItem,
} from "../lib/agent/llm/transcript";
import { ToolError } from "../lib/agent/toolTypes";
import { aiStats } from "../lib/aiReview";
import type { Slice } from "./shared";

export interface AgentChatSlice {
  agentPanelOpen: boolean;
  agentStatus: AgentStatus | null;
  agentStatusLoading: boolean;
  agentStatusError: string | null;
  agentTranscript: AgentTranscript;
  agentRunning: boolean;
  agentCurrentRunId: string | null;
  agentError: string | null;

  setAgentPanelOpen(open: boolean): void;
  refreshAgentStatus(): Promise<void>;
  loadAgentTranscriptForProject(projectId: string): Promise<void>;
  sendAgentMessage(prompt: string): Promise<void>;
  stopAgentRun(): void;
  clearAgentConversation(): Promise<void>;
  syncAgentReviewStats(): void;
}

const STREAM_CHECKPOINT_DEBOUNCE_MS = 400;

let activeAbortController: AbortController | null = null;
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
    agentCurrentRunId: null,
    agentError: null,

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

    sendAgentMessage: async (rawPrompt) => {
      const prompt = rawPrompt.trim();
      if (!prompt || get().agentRunning) return;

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
      const originProjectName = project.name;
      const projectKey = transcriptKeyOf(originProjectId);
      const isStillOriginProject = () =>
        get().projectSession === originSession && get().project.id === originProjectId;

      // Acquire the run lock and install the abort controller BEFORE any async work
      // so concurrent sends are rejected and Stop cancels during startup too.
      const abortController = new AbortController();
      activeAbortController = abortController;
      set({ agentRunning: true, agentError: null });

      const releaseLock = () => {
        if (activeAbortController === abortController) {
          activeAbortController = null;
        }
        set({ agentRunning: false, agentCurrentRunId: null });
      };

      try {
        // Ensure transcript belongs to current takeoff before appending.
        if (get().agentTranscript.projectId !== projectKey) {
          await get().loadAgentTranscriptForProject(projectKey);
        }
      } catch (e) {
        releaseLock();
        set({ agentError: friendlyAgentError(e) });
        return;
      }

      if (abortController.signal.aborted || !isStillOriginProject()) {
        releaseLock();
        return;
      }

      let runMeta: Awaited<ReturnType<typeof startAgentRunAsUser>>;
      try {
        runMeta = await startAgentRunAsUser({
          takeoffName: originProjectName,
          takeoffExternalId: originProjectId,
        });
      } catch (e) {
        if (await get().handleSignedOut(e)) {
          releaseLock();
          set({ agentStatus: null });
          return;
        }
        releaseLock();
        set({ agentError: friendlyAgentError(e) });
        void get().refreshAgentStatus();
        return;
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
        return;
      }

      const historyBefore =
        get().agentTranscript.projectId === projectKey ? get().agentTranscript.messages : [];
      const userMessage: TranscriptMessage = {
        id: nextId("u"),
        role: "user",
        text: prompt,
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
        ...emptyTranscript(projectKey),
        lastRunId: runMeta.runId,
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

      const boundCtx = bindAgentContextToProject(appContext, isStillOriginProject);

      let finalStatus: "completed" | "aborted" | "error" = "completed";
      let errorMessage: string | undefined;

      try {
        const result = await runTakeoffAgentTurn({
          history: historyBefore,
          prompt,
          ctx: boundCtx,
          modelId: runMeta.model,
          maxTurns: runMeta.maxTurnsPerRun,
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
        });

        if (result.aborted) {
          finalStatus = "aborted";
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
        // Close out any dangling running tool badges on abort/error.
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
          return { ...m, ...(tools && tools.length > 0 ? { tools } : {}) };
        }, "none");

        releaseLock();
        void saveAgentTranscript(runTranscript);

        const stats = isStillOriginProject() ? aiStats(get().project) : null;
        if (finalStatus === "completed" && stats !== null && stats.pending > 0) {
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
          hasAnyAi && stats
            ? reportAgentReviewStatsAsUser({ runId: runMeta.runId, reviewStats: stats })
            : Promise.resolve(null),
        ])
          .catch(() => undefined)
          .finally(() => {
            void get().refreshAgentStatus();
          });
      }
    },

    stopAgentRun: () => {
      activeAbortController?.abort();
    },

    clearAgentConversation: async () => {
      if (get().agentRunning) return;
      transcriptRev += 1;
      const fresh = emptyTranscript(transcriptKeyOf(get().project.id));
      set({ agentTranscript: fresh, agentError: null });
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
  };
};
