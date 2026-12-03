/**
 * The pass as data: its phases in order, each with the tools it is offered and how many runs it
 * gets. The definition lives in `@rlpapp/shared/takeoff/agentPass`, because the backend's
 * workflow, which owns the pass on the web, counts the runs of each phase with the same numbers;
 * this file gives it the names the editor uses.
 */
import {
  TAKEOFF_PASS_PHASES,
  type TakeoffPassPhase,
  takeoffPassPhase,
} from "@rlpapp/shared/takeoff/agentPass";

export type PassPhase = TakeoffPassPhase;

export const PASS_PHASES: readonly PassPhase[] = TAKEOFF_PASS_PHASES;

export const passPhase = takeoffPassPhase;
