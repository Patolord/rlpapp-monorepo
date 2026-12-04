/**
 * The pass over the open takeoff as the app drives it (lib/agent/pass), behind the chat slice's
 * `runAgentPass`, `approveAgentPlan` and `endAgentPass` (agentChat.ts): one phase per turn of
 * the agent (agentTurn.ts, through `sendAgentMessage`) until the plan needs approval, a phase
 * does not get done or the pass is finished. A plan sent back with adjustments is
 * agentPlanRevision.ts, and the reading run on the server agentServerReading.ts.
 */
import {
  type AgentTranscript,
  saveAgentTranscript,
  type TranscriptNotice,
} from "../lib/agent/llm/transcript";
import {
  notePassDrivenHere,
  PASS_HELD_ELSEWHERE,
  passHeldElsewhere,
} from "../lib/agent/pass/elsewhere";
import { localPassDriver, runPass, stuckSummary } from "../lib/agent/pass/runner";
import { serverPassApi } from "../lib/agent/pass/serverApi";
import { openServerPass, PassAbortedError } from "../lib/agent/pass/serverDriver";
import { planSnapshot } from "../lib/agent/planOverview";
import { approvePlan, endPass, type PassStart, passStep, startPass } from "../lib/agent/workflow";
import { aiStats } from "../lib/aiReview";
import { isWebMode } from "../lib/webHost";
import { getActiveWebWorkspace, saveWebWorkspace } from "../lib/webWorkspace";
import { agentRun, friendlyAgentError, TURN_NOT_RUN } from "./agentRunState";
import { agentWantsServerReading, runAgentServerReading } from "./agentServerReading";
import type { State } from "./index";
import type { SetState } from "./shared";

/** Start or go on with the pass over this takeoff, driven by the app. */
export async function runAgentPass(
  set: SetState,
  get: () => State,
  start: PassStart = {},
): Promise<void> {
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
  agentRun.activePassAbort = passAbort;
  set({ agentPassActive: true, agentError: null });
  let serverPassId: string | undefined;
  try {
    // a pass another tab or session is driving now is not taken from it (pass/elsewhere.ts)
    if (isWebMode() && (await passHeldElsewhere(serverPassApi, originProjectId))) {
      if (sameProject()) set({ agentError: PASS_HELD_ELSEWHERE });
      return;
    }
    // another takeoff was opened, or the user stopped, while the backend was asked: no pass
    // begins, on the takeoff open now or on the backend
    if (!sameProject() || passAbort.signal.aborted) return;
    // started here, not by the model: the plan gate holds from the first tool call
    get().commit((p) => startPass(p, start));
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
      // The pass reads only the takeoff it began on. Another one may have been opened while the
      // backend's pass was opened or its reading saved, or between two phases (while a phase's
      // run was saved or reported): the pass ends there, before the other takeoff's state is
      // decided on or reported as its own.
      project: () => {
        if (!sameProject()) throw new PassAbortedError("stopped");
        return get().project;
      },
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
        agentRun.transcriptRev += 1;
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
    // the user stopped the pass, or opened another takeoff, while it waited for the backend:
    // nothing to report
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
    if (agentRun.activePassAbort === passAbort) agentRun.activePassAbort = null;
    set({ agentPassActive: false, agentPassPhase: null });
  }
}

/** Approve the plan the agent put to the user and, when it can run, let it go on. */
export function approveAgentPlan(get: () => State): void {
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
}

/** Close the pass under way: its phases and inventory leave the takeoff, the markings stay. */
export function endAgentPass(get: () => State): void {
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
}
