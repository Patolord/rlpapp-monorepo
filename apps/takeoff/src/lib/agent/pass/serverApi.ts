/**
 * The backend's pass API as the signed-in user, in the shape the server driver takes. Each call
 * is made when it is used, never when this file loads: the editor outside the web never calls
 * them.
 */
import {
  activeAgentPassAsUser,
  approveAgentPassPlanAsUser,
  cancelAgentPassAsUser,
  getAgentPassAsUser,
  reportAgentPassPhaseAsUser,
  reportAgentPassStateAsUser,
  requestAgentPassPlanRevisionAsUser,
  startAgentPassAsUser,
} from "../../account/convex";
import { getWebHost } from "../../webHost";
import type { PassApi } from "./serverDriver";

export const serverPassApi: PassApi = {
  start: (args) => startAgentPassAsUser(args),
  active: (takeoffExternalId) => activeAgentPassAsUser(takeoffExternalId),
  get: (passId) => getAgentPassAsUser(passId),
  reportState: (passId, state) => reportAgentPassStateAsUser(passId, state),
  reportPhase: (passId, seq, report) => reportAgentPassPhaseAsUser(passId, seq, report),
  approvePlan: (passId, plan) => approveAgentPassPlanAsUser(passId, plan),
  requestPlanRevision: (passId, feedback) => requestAgentPassPlanRevisionAsUser(passId, feedback),
  cancel: (passId) => cancelAgentPassAsUser(passId),
  // the dashboard's subscription to the pass, read when a wait begins: a host that gives none
  // (an older dashboard) leaves the driver reading the pass again and again
  get watch() {
    return getWebHost()?.watchAgentPass;
  },
};
