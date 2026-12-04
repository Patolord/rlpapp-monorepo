/**
 * What a pass cost, phase by phase. The app runs a pass as four phases, each its own
 * conversation, and a phase that does not get done runs again: so the unit measured is one run
 * of a phase, and the totals are per phase (over its runs) and for the pass. The marking is run
 * one discipline at a time, so each of its runs also says which one it was for. This is the
 * baseline behind choices such as which model each phase gets. Pure.
 */
import {
  isTakeoffAgentEffort,
  isTakeoffAgentModelId,
  type TakeoffAgentEffort,
} from "@rlpapp/shared/takeoff/agentModels";
import { TAKEOFF_PASS_PHASE_IDS, type TakeoffPassPhaseId } from "@rlpapp/shared/takeoff/agentPass";
import type { PassOutcome } from "../agent/pass/runner";
import type { PassQuality } from "./phaseQuality";

/**
 * How a conversation ended: by itself, or cut at the turn limit, at the output-token limit, with
 * nothing said at the end, or by a failed model call. Only the first is a phase that finished.
 */
export type ConversationEnd = "completed" | "turn_limit" | "token_limit" | "no_text" | "error";

/** What one conversation spent. */
export interface ConversationUsage {
  turns: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  costMicroUsd: number;
  /** Wall time. */
  durationMs: number;
  toolCalls: number;
  toolErrors: number;
  toolsCalled: Record<string, number>;
  imagesSent: number;
  /** Times the history was summarised to fit the context window; its cost is in the tokens. */
  compactions: number;
  /**
   * Model calls billed at the model's long-context rates (a prompt above its threshold: Haiku
   * 5.5, 100K tokens at five times the price), and what they cost; included in the totals above.
   * Absent in metrics files saved before they were measured.
   */
  longContextCalls?: number;
  longContextCostMicroUsd?: number;
}

/** One run of a phase. */
export interface EvalPhaseRun extends ConversationUsage {
  phase: TakeoffPassPhaseId;
  /**
   * The unit of the marking the run was for, by the name the app shows (a discipline, see
   * agent/markingUnits.ts): the marking runs one unit per conversation. Absent in other phases.
   */
  unit?: string;
  /** 1 for the first run of the phase in this pass; in the marking, of the unit. */
  attempt: number;
  model: string;
  effort?: TakeoffAgentEffort;
  ended: ConversationEnd;
  /** Why the model call failed, when `ended` is "error". */
  error?: string;
}

/** A phase over all its runs. */
export interface EvalPhaseTotals extends ConversationUsage {
  phase: TakeoffPassPhaseId;
  attempts: number;
  /** Runs that did not end by themselves. */
  unfinished: number;
  models: string[];
}

/** The per-phase block of a run's metrics. */
export interface EvalPassMetrics {
  /** How the pass ended (pass/runner.ts): done, stuck in a phase, stopped, or at the approval. */
  outcome: PassOutcome;
  /** Every run of a phase, in the order they ran. */
  runs: EvalPhaseRun[];
  /** The same, summed per phase. */
  phases: EvalPhaseTotals[];
  /** Each phase against the reference, when the run had one. */
  quality?: PassQuality;
}

export const emptyUsage = (): ConversationUsage => ({
  turns: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  costMicroUsd: 0,
  durationMs: 0,
  toolCalls: 0,
  toolErrors: 0,
  toolsCalled: {},
  imagesSent: 0,
  compactions: 0,
  longContextCalls: 0,
  longContextCostMicroUsd: 0,
});

export function sumUsage(parts: readonly ConversationUsage[]): ConversationUsage {
  const total = emptyUsage();
  for (const part of parts) {
    total.turns += part.turns;
    total.inputTokens += part.inputTokens;
    total.outputTokens += part.outputTokens;
    total.cacheReadTokens += part.cacheReadTokens;
    total.cacheCreationTokens += part.cacheCreationTokens;
    total.costMicroUsd += part.costMicroUsd;
    total.durationMs += part.durationMs;
    total.toolCalls += part.toolCalls;
    total.toolErrors += part.toolErrors;
    total.imagesSent += part.imagesSent;
    total.compactions += part.compactions;
    total.longContextCalls = (total.longContextCalls ?? 0) + (part.longContextCalls ?? 0);
    total.longContextCostMicroUsd =
      (total.longContextCostMicroUsd ?? 0) + (part.longContextCostMicroUsd ?? 0);
    for (const [name, count] of Object.entries(part.toolsCalled)) {
      total.toolsCalled[name] = (total.toolsCalled[name] ?? 0) + count;
    }
  }
  return total;
}

/** The runs summed per phase, in the order of the pass; a phase that never ran is left out. */
export function phaseTotals(runs: readonly EvalPhaseRun[]): EvalPhaseTotals[] {
  return TAKEOFF_PASS_PHASE_IDS.flatMap((phase) => {
    const own = runs.filter((r) => r.phase === phase);
    if (own.length === 0) return [];
    return [
      {
        phase,
        attempts: own.length,
        unfinished: own.filter((r) => r.ended !== "completed").length,
        models: [...new Set(own.map((r) => r.model))],
        ...sumUsage(own),
      },
    ];
  });
}

/** The model and effort of one phase, where they differ from the run's. */
export interface PhaseSetting {
  model?: string;
  effort?: TakeoffAgentEffort;
}

export type PhaseSettings = Partial<Record<TakeoffPassPhaseId, PhaseSetting>>;

/**
 * Per-phase model and effort as the command line gives them: `reading=claude-haiku-5-5,
 * marking=claude-sonnet-5-5` and `reading=low`. Throws with what is wrong (pt-BR: the script
 * prints it).
 */
export function parsePhaseSettings(models?: string, efforts?: string): PhaseSettings {
  const out: PhaseSettings = {};
  const each = (
    spec: string | undefined,
    flag: string,
    set: (s: PhaseSetting, v: string) => void,
  ) => {
    for (const pair of (spec ?? "").split(",")) {
      if (!pair.trim()) continue;
      const [phase, value] = pair.split("=").map((s) => s.trim());
      const id = TAKEOFF_PASS_PHASE_IDS.find((p) => p === phase);
      if (!id || !value) {
        throw new Error(
          `--${flag}: "${pair.trim()}" não é fase=valor (fases: ${TAKEOFF_PASS_PHASE_IDS.join(", ")})`,
        );
      }
      const setting = out[id] ?? {};
      set(setting, value);
      out[id] = setting;
    }
  };
  each(models, "phase-model", (setting, value) => {
    if (!isTakeoffAgentModelId(value)) throw new Error(`--phase-model: modelo inválido (${value})`);
    setting.model = value;
  });
  each(efforts, "phase-effort", (setting, value) => {
    if (!isTakeoffAgentEffort(value)) {
      throw new Error(`--phase-effort: esforço inválido (${value}): use low, medium ou high`);
    }
    setting.effort = value;
  });
  return out;
}
