import {
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  MAX_AGENT_TURNS_PER_RUN,
  MIN_AGENT_TURNS_PER_RUN,
  type TakeoffAgentEffort,
  type TakeoffAgentSettings,
} from "@rlpapp/shared/takeoff/agentModels";
import { TAKEOFF_PASS_PHASES, type TakeoffPassPhaseId } from "@rlpapp/shared/takeoff/agentPass";
import {
  resolveTakeoffAgentRunSettings,
  type TakeoffAgentPhaseOverride,
  type TakeoffAgentPhaseOverrides,
  type TakeoffAgentPhaseOverridesInput,
} from "@rlpapp/shared/takeoff/agentPhaseSettings";
import { ruleViolation } from "../../lib/domainErrors";

/**
 * Per-phase agent settings on the backend: what the dashboard publishes is
 * checked against the same lists and ranges as the company's global values,
 * and the proxy enforces on each turn what the run was started with.
 */

/**
 * Validates the overrides the dashboard sends. A phase with nothing set, and
 * the whole field when no phase sets anything, are left out, so the stored
 * settings of a company that uses no override stay as they were.
 */
export function sanitizeTakeoffAgentPhaseOverrides(
  input: TakeoffAgentPhaseOverridesInput | undefined
): TakeoffAgentPhaseOverrides | undefined {
  if (!input) return undefined;
  const out: TakeoffAgentPhaseOverrides = {};
  for (const phase of TAKEOFF_PASS_PHASES) {
    const raw = input[phase.id];
    if (!raw) continue;
    const override: TakeoffAgentPhaseOverride = {};

    const model = raw.model?.trim();
    if (model) {
      if (!isTakeoffAgentModelId(model)) {
        throw ruleViolation(`Fase ${phase.label}: modelo desconhecido (${model})`);
      }
      override.model = model;
    }

    if (raw.effort !== undefined) {
      if (!isTakeoffAgentEffort(raw.effort)) {
        throw ruleViolation(`Fase ${phase.label}: esforço inválido (${String(raw.effort)})`);
      }
      override.effort = raw.effort;
    }

    if (raw.maxTurnsPerRun !== undefined) {
      if (!Number.isFinite(raw.maxTurnsPerRun)) {
        throw ruleViolation(
          `Fase ${phase.label}: informe um número válido no máximo de turnos`
        );
      }
      const turns = Math.round(raw.maxTurnsPerRun);
      if (turns < MIN_AGENT_TURNS_PER_RUN || turns > MAX_AGENT_TURNS_PER_RUN) {
        throw ruleViolation(
          `Fase ${phase.label}: o máximo de turnos deve ficar entre ${MIN_AGENT_TURNS_PER_RUN} e ${MAX_AGENT_TURNS_PER_RUN}`
        );
      }
      override.maxTurnsPerRun = turns;
    }

    if (Object.keys(override).length > 0) out[phase.id] = override;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * The settings the proxy enforces on a turn of a run. Model and effort are the
 * ones the run was started with (`startRun` resolved them for its phase and
 * recorded them), so every turn of a run goes to one model, the run shows what
 * was really used and the ledger prices that model. The turn limit is not
 * recorded on the run: it is the current one for the run's phase. The rest
 * (kill switch, budgets, tokens per turn) is the company's, read now.
 */
export function takeoffAgentSettingsForRun(
  settings: TakeoffAgentSettings,
  run: { model: string; effort: TakeoffAgentEffort; passPhase?: TakeoffPassPhaseId }
): TakeoffAgentSettings {
  const current = resolveTakeoffAgentRunSettings(settings, run.passPhase);
  return {
    ...settings,
    // a model that left the catalog since the run started cannot be sent upstream
    model: isTakeoffAgentModelId(run.model) ? run.model : current.model,
    effort: run.effort,
    maxTurnsPerRun: current.maxTurnsPerRun,
  };
}
