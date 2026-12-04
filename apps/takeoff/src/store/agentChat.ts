/**
 * The built-in agent's chat in the store: the panel, the agent's status for this account, the
 * conversation of the open takeoff (loaded, compacted, cleared) and Stop. A turn of the agent is
 * agentTurn.ts, the pass the app drives agentPass.ts and a plan sent back agentPlanRevision.ts;
 * what they share outside the store is agentRunState.ts.
 */
import {
  type AgentStatus,
  fetchAgentStatusAsUser,
  finishAgentRunAsUser,
  refusalMessage,
  reportAgentReviewStatsAsUser,
  startAgentRunAsUser,
} from "../lib/account/convex";
import { splitMessagesForChatCompaction, summarizeChatMessages } from "../lib/agent/llm/compaction";
import { createProxyAnthropicModel } from "../lib/agent/llm/run";
import {
  type AgentTranscript,
  emptyTranscript,
  loadAgentTranscript,
  saveAgentTranscript,
} from "../lib/agent/llm/transcript";
import type { PhaseRun, PhaseTurn } from "../lib/agent/pass/runner";
import type { AgentTaskRun } from "../lib/agent/task";
import type { PassStart, WorkflowPhase } from "../lib/agent/workflow";
import { aiStats } from "../lib/aiReview";
import { approveAgentPlan, endAgentPass, runAgentPass } from "./agentPass";
import { sendAgentPlanBack } from "./agentPlanRevision";
import { agentRun, friendlyAgentError, transcriptKeyOf } from "./agentRunState";
import { sendAgentMessage } from "./agentTurn";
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
   * turn, until the pass is finished, a phase does not get done, or the plan waits for the user
   * (only when they chose to approve it). `start` is what the user said when starting a new
   * pass; a pass under way keeps its own.
   */
  runAgentPass(start?: PassStart): Promise<void>;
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
      const revAtStart = agentRun.transcriptRev;
      const sessionAtStart = get().projectSession;
      const loaded = await loadAgentTranscript(key);
      // Apply only when neither the project nor the transcript changed while reading disk.
      if (
        agentRun.transcriptRev === revAtStart &&
        get().projectSession === sessionAtStart &&
        transcriptKeyOf(get().project.id) === key
      ) {
        agentRun.transcriptRev += 1;
        set({ agentTranscript: loaded, agentError: null });
      }
    },

    sendAgentMessage: (rawPrompt, run) => sendAgentMessage(set, get, rawPrompt, run),

    runAgentPass: (start) => runAgentPass(set, get, start),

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
      agentRun.activeAbortController = abortController;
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
        agentRun.transcriptRev += 1;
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
        if (agentRun.activeAbortController === abortController) {
          agentRun.activeAbortController = null;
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
      agentRun.activePassAbort?.abort();
      agentRun.activeAbortController?.abort();
    },

    clearAgentConversation: async () => {
      if (get().agentRunning || get().agentCompacting) return;
      agentRun.transcriptRev += 1;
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

    approveAgentPlan: () => approveAgentPlan(get),

    requestAgentPlanRevision: (feedback) => sendAgentPlanBack(get, feedback),

    endAgentPass: () => endAgentPass(get),
  };
};
