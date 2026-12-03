/**
 * Per-phase settings of the AI agent's pass: for each phase of the pass
 * (`TAKEOFF_PASS_PHASES`) the company may override the model, the effort and
 * the turn limit of the runs of that phase. Whatever a phase does not set
 * comes from the company's global agent settings, so a company with no
 * overrides behaves exactly as it did before they existed.
 *
 * The rule lives here because the backend applies it (when a run starts and on
 * every turn of the proxy) and the dashboard shows it.
 */

import {
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  MAX_AGENT_TURNS_PER_RUN,
  MIN_AGENT_TURNS_PER_RUN,
  type TakeoffAgentEffort,
  type TakeoffAgentModelId,
} from "./agentModels";
import { TAKEOFF_PASS_PHASE_IDS, type TakeoffPassPhaseId } from "./agentPass";

/** What one phase sets by itself; an absent field means "the company's value". */
export interface TakeoffAgentPhaseOverride {
  model?: TakeoffAgentModelId;
  effort?: TakeoffAgentEffort;
  /** Maximum model turns of one run of this phase. */
  maxTurnsPerRun?: number;
}

export type TakeoffAgentPhaseOverrides = Partial<
  Record<TakeoffPassPhaseId, TakeoffAgentPhaseOverride>
>;

/** The settings a phase can override, resolved for one run. */
export interface TakeoffAgentRunSettings {
  model: TakeoffAgentModelId;
  effort: TakeoffAgentEffort;
  maxTurnsPerRun: number;
}

/**
 * The model, effort and turn limit of a run. A run outside a pass (`phase`
 * absent) always gets the company's values.
 */
export function resolveTakeoffAgentRunSettings(
  settings: TakeoffAgentRunSettings & { phaseOverrides?: TakeoffAgentPhaseOverrides },
  phase?: TakeoffPassPhaseId | null,
): TakeoffAgentRunSettings {
  const override = phase ? settings.phaseOverrides?.[phase] : undefined;
  return {
    model: override?.model ?? settings.model,
    effort: override?.effort ?? settings.effort,
    maxTurnsPerRun: override?.maxTurnsPerRun ?? settings.maxTurnsPerRun,
  };
}

/** How many phases set at least one value. */
export function countTakeoffAgentPhaseOverrides(
  overrides: TakeoffAgentPhaseOverrides | undefined,
): number {
  if (!overrides) return 0;
  return TAKEOFF_PASS_PHASE_IDS.filter((id) => {
    const o = overrides[id];
    return (
      o !== undefined &&
      (o.model !== undefined || o.effort !== undefined || o.maxTurnsPerRun !== undefined)
    );
  }).length;
}

/** The overrides as loosely typed input: stored documents and form payloads. */
export type TakeoffAgentPhaseOverridesInput = Partial<
  Record<string, { model?: string; effort?: string; maxTurnsPerRun?: number } | undefined>
>;

/**
 * Reads stored overrides defensively, the way the global settings are read: a
 * model or effort that left the catalog, or a turn limit out of range, is
 * dropped, so that phase falls back to the company's value instead of sending
 * the proxy something it cannot use. Returns undefined when nothing is left.
 */
export function normalizeTakeoffAgentPhaseOverrides(
  input: TakeoffAgentPhaseOverridesInput | undefined | null,
): TakeoffAgentPhaseOverrides | undefined {
  if (!input) return undefined;
  const out: TakeoffAgentPhaseOverrides = {};
  for (const id of TAKEOFF_PASS_PHASE_IDS) {
    const raw = input[id];
    if (!raw) continue;
    const override: TakeoffAgentPhaseOverride = {};
    if (typeof raw.model === "string" && isTakeoffAgentModelId(raw.model)) {
      override.model = raw.model;
    }
    if (typeof raw.effort === "string" && isTakeoffAgentEffort(raw.effort)) {
      override.effort = raw.effort;
    }
    if (
      typeof raw.maxTurnsPerRun === "number" &&
      Number.isInteger(raw.maxTurnsPerRun) &&
      raw.maxTurnsPerRun >= MIN_AGENT_TURNS_PER_RUN &&
      raw.maxTurnsPerRun <= MAX_AGENT_TURNS_PER_RUN
    ) {
      override.maxTurnsPerRun = raw.maxTurnsPerRun;
    }
    if (Object.keys(override).length > 0) out[id] = override;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
