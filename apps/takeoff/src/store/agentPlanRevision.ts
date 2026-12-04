/**
 * The user's other answer to the plan of a pass: not an approval, but what to change in it. The
 * plan is reopened on the takeoff with the user's words kept for the planning phase, and the
 * same pass goes on: `runAgentPass` finds the adjustments on the takeoff, tells the backend's
 * pass on the web that the plan was sent back (lib/agent/pass/serverDriver.ts) and runs the
 * planning phase again.
 */
import { requestPlanRevision } from "../lib/agent/workflow";
import { isWebMode } from "../lib/webHost";
import { getActiveWebWorkspace, saveWebWorkspace } from "../lib/webWorkspace";
import type { State } from "./index";

/**
 * Send the plan back with `feedback`. Only a plan the built-in agent asked for: an external
 * agent (MCP) is answered in its own conversation, and a built-in run started beside it would
 * have two agents planning the same takeoff. Resolves with whether the plan was sent back.
 */
export async function sendAgentPlanBack(get: () => State, feedback: string): Promise<boolean> {
  const { agentRunning, agentCompacting, agentPassActive, project, projectSession } = get();
  const checkpoint = project.aiWorkflow?.checkpoint;
  if (checkpoint?.status !== "requested" || checkpoint.requestedBy !== "builtin") return false;
  if (!feedback.trim() || agentRunning || agentCompacting || agentPassActive) return false;
  get().commit((p) => requestPlanRevision(p, feedback, Date.now()));
  get().setStatus("Ajustes enviados: o agente vai refazer o plano");
  // On the web the takeoff is what a reloaded page comes back to. Saved before the backend is
  // told, a reload cannot show the plan waiting again on a pass that already went back to
  // planning (approving it then would mark with no approval recorded).
  if (isWebMode() && getActiveWebWorkspace() && get().dirty) {
    await saveWebWorkspace({ silent: true }).catch(() => false);
    if (get().projectSession !== projectSession) return true;
  }
  void get().runAgentPass();
  return true;
}
