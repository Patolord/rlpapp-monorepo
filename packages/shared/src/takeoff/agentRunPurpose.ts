/**
 * What a run of the takeoff AI agent was for, when it is neither a message in
 * the chat nor a phase of the pass. The editor tags the run when it starts it,
 * the backend keeps the tag on the ledger (`takeoffAgentRuns.purpose`) and the
 * dashboard shows it, so its cost is told apart from the cost of a takeoff.
 *
 * - `review_lessons`: the short run that reads what a person decided in the
 *   review of the agent's suggestions and proposes lessons for the company's
 *   memory.
 */

import { type TakeoffPassPhaseId, takeoffPassRunLabel } from "./agentPass";

export const TAKEOFF_AGENT_RUN_PURPOSES = ["review_lessons"] as const;

export type TakeoffAgentRunPurpose = (typeof TAKEOFF_AGENT_RUN_PURPOSES)[number];

/** As the dashboard and the editor name it, in Portuguese. */
export const TAKEOFF_AGENT_RUN_PURPOSE_LABELS: Record<TakeoffAgentRunPurpose, string> = {
  review_lessons: "Lições da revisão",
};

export function isTakeoffAgentRunPurpose(value: unknown): value is TakeoffAgentRunPurpose {
  return (TAKEOFF_AGENT_RUN_PURPOSES as readonly unknown[]).includes(value);
}

/**
 * What kind of run a row of the ledger is, as the dashboard writes it beside
 * the run: the phase of the pass it ran (with the unit, for a run of the
 * marking), or what it was for outside the pass.
 * Null for a message in the chat, which needs no label.
 */
export function takeoffAgentRunKindLabel(run: {
  passPhase?: TakeoffPassPhaseId | null;
  passUnit?: string | null;
  purpose?: TakeoffAgentRunPurpose | null;
}): string | null {
  if (run.passPhase) return `Fase: ${takeoffPassRunLabel(run.passPhase, run.passUnit)}`;
  if (run.purpose) return TAKEOFF_AGENT_RUN_PURPOSE_LABELS[run.purpose];
  return null;
}
